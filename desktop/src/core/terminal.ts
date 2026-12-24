// Sign-ins and installs for the AI tools, run where the tools run and shown in the app.
// Sign-in programs want a terminal, so they get a pseudo-terminal (`script`); what they print
// (a link and a code, usually) streams to the screen, and a line typed there goes back in.
import spawn from "cross-spawn";
import type { ChildProcess } from "node:child_process";
import { agentByID, toolEnv } from "./agents";
import { uuid } from "./util";

const INSTALL: Record<string, string> = {
  claude: "npm install -g @anthropic-ai/claude-code",
  codex: "npm install -g @openai/codex",
  gemini: "npm install -g @google/gemini-cli",
  grok: "npm install -g @xai-official/grok",
  copilot: "npm install -g @github/copilot",
  opencode: "npm install -g opencode-ai",
};

const SIGN_IN: Record<string, string> = {
  claude: "claude auth login",
  codex: "codex login --device-auth",
  grok: "grok login --device-auth",
  opencode: "opencode auth login",
  kiro: "kiro-cli login",
  gemini: "gemini",
  copilot: "copilot",
};

export const canInstall = (id: string) => id in INSTALL;
export const canSignIn = (id: string) => id in SIGN_IN;

// A pseudo-terminal between a pipe and the program: what's typed in the app goes in, what the
// program prints comes out. `script` can't do this on macOS without a real terminal, so it's Python.
const PTY = `
import fcntl, os, pty, select, signal, struct, subprocess, sys, termios
m, s = pty.openpty()
fcntl.ioctl(s, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 110, 0, 0))
p = subprocess.Popen(["sh", "-c", sys.argv[1]], stdin=s, stdout=s, stderr=s, start_new_session=True)
os.close(s)
signal.signal(signal.SIGTERM, lambda *_: (p.terminate(), sys.exit(143)))
open_in = True
while True:
    r, _, _ = select.select([m] + ([0] if open_in else []), [], [], 0.2)
    if m in r:
        try:
            data = os.read(m, 4096)
        except OSError:
            data = b""
        if not data:
            break
        os.write(1, data)
    if 0 in r:
        data = os.read(0, 4096)
        if data:
            os.write(m, data)
        else:
            open_in = False
    if p.poll() is not None and not select.select([m], [], [], 0)[0]:
        break
sys.exit(p.wait())
`;

// Colors, cursor moves and the like; the screen shows plain text.
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]|\r(?!\n)/g;

interface Run { id: string; title: string; child: ChildProcess; output: string; done: boolean; code: number | null }

export class Terminals {
  private runs = new Map<string, Run>();

  constructor(private emit: (id: string, payload: any) => void) {}

  start(kind: string, agentID: string): { id: string; title: string } {
    const agent = agentByID(agentID);
    const command = kind === "install" ? INSTALL[agentID] : SIGN_IN[agentID];
    if (!agent || !command) throw new Error(`Wolf Leader can't ${kind === "install" ? "install" : "sign in to"} that tool from here.`);
    for (const run of this.runs.values()) if (!run.done) run.child.kill();
    const id = uuid();
    const title = `${kind === "install" ? "Installing" : "Signing in to"} ${agent.name}`;
    // A pseudo-terminal, so sign-in programs show their prompts instead of refusing to run.
    const child = spawn("python3", ["-u", "-c", PTY, command], { env: { ...toolEnv(), TERM: "dumb", NO_COLOR: "1", COLUMNS: "120", BROWSER: "echo" }, stdio: ["pipe", "pipe", "pipe"] });
    const run: Run = { id, title, child, output: `$ ${command}\n`, done: false, code: null };
    this.runs.set(id, run);
    const add = (chunk: Buffer | string) => {
      const text = String(chunk).replace(ANSI, "");
      run.output = (run.output + text).slice(-40_000);
      this.emit(id, { output: run.output, done: false });
    };
    child.stdout!.on("data", add);
    child.stderr!.on("data", add);
    child.on("error", (error: Error) => add(`\n${error.message}\n`));
    child.on("close", (code: number | null) => {
      run.done = true;
      run.code = code;
      run.output += code === 0 ? "\n✓ Done.\n" : `\nStopped (exit ${code}).\n`;
      this.emit(id, { output: run.output, done: true, code });
    });
    return { id, title };
  }

  /** A typed line (Enter is added), or with `raw` a key as-is: arrows, Escape. */
  input(id: string, text: string, raw = false): void {
    const run = this.runs.get(id);
    if (!run || run.done) return;
    run.child.stdin!.write(raw ? text : text + "\r");
    if (!raw) run.output += "\n";
  }

  stop(id: string): void {
    this.runs.get(id)?.child.kill();
  }

  get(id: string) {
    const run = this.runs.get(id);
    return run ? { id, title: run.title, output: run.output, done: run.done, code: run.code } : null;
  }
}

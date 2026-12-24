// Sign-ins and installs for the AI tools, run where the tools run and shown in the app.
// Sign-in programs want a terminal, so they get a pseudo-terminal; what they print (a link and a
// code, usually) streams to the screen, and a line typed there goes back in. Every sign-in here
// works without a browser on this machine: the person opens the link wherever they are.
import spawn from "cross-spawn";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentByID, agentStatus, toolEnv } from "./agents";
import { uuid } from "./util";

const INSTALL: Record<string, string> = {
  claude: "npm install -g @anthropic-ai/claude-code",
  codex: "npm install -g @openai/codex",
  gemini: "npm install -g @google/gemini-cli",
  grok: "npm install -g @xai-official/grok",
  copilot: "npm install -g @github/copilot",
  opencode: "npm install -g opencode-ai",
  cursor: "curl https://cursor.com/install -fsS | bash",
};

const SIGN_IN: Record<string, string> = {
  claude: "claude auth login",
  codex: "codex login --device-auth",
  grok: "grok login --device-auth",
  opencode: "opencode auth login",
  kiro: "kiro-cli login",
  gemini: "gemini",
  copilot: "copilot",
  cursor: "cursor-agent login",
};

/** What each sign-in needs so it prints a link instead of trying to open a browser here. */
const SIGN_IN_ENV: Record<string, Record<string, string>> = {
  gemini: { NO_BROWSER: "true" },
  cursor: { NO_OPEN_BROWSER: "1" },
};

/** Gemini asks whether to trust the folder and which sign-in to use before it shows a link;
 *  answer both in its settings unless they're already set. The folder check is only turned off
 *  on the server, which runs Gemini in its own project copies. */
function prepareGemini(): void {
  const file = path.join(os.homedir(), ".gemini", "settings.json");
  let settings: any = {};
  try {
    settings = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}
  settings.security ??= {};
  settings.security.auth ??= {};
  settings.security.auth.selectedType ??= "oauth-personal";
  if (process.env.WOLF_WEB === "1") settings.security.folderTrust ??= { enabled: false };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
}

export const canInstall = (id: string) => id in INSTALL;
export const canSignIn = (id: string) => id in SIGN_IN;

// A pseudo-terminal between a pipe and the program: what's typed in the app goes in, what the
// program prints comes out. `script` can't do this on macOS without a real terminal, so it's Python.
const PTY = `
import fcntl, os, pty, select, signal, struct, subprocess, sys, termios
m, s = pty.openpty()
fcntl.ioctl(s, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 400, 0, 0))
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

interface Run { id: string; title: string; child: ChildProcess; output: string; done: boolean; code: number | null; signedIn?: boolean; watch?: NodeJS.Timeout }

export class Terminals {
  private runs = new Map<string, Run>();

  constructor(private emit: (id: string, payload: any) => void) {}

  start(kind: string, agentID: string): { id: string; title: string } {
    const agent = agentByID(agentID);
    const command = kind === "install" ? INSTALL[agentID] : SIGN_IN[agentID];
    if (!agent || !command) throw new Error(`Wolf Leader can't ${kind === "install" ? "install" : "sign in to"} that tool from here.`);
    for (const run of this.runs.values()) if (!run.done) run.child.kill();
    const signIn = kind !== "install";
    if (signIn && agentID === "gemini") prepareGemini();
    const id = uuid();
    const title = `${signIn ? "Signing in to" : "Installing"} ${agent.name}`;
    // A pseudo-terminal, so sign-in programs show their prompts instead of refusing to run.
    const env = { ...toolEnv(), TERM: "dumb", NO_COLOR: "1", COLUMNS: "400", BROWSER: "echo", ...(signIn ? SIGN_IN_ENV[agentID] : {}) };
    const child = spawn("python3", ["-u", "-c", PTY, command], { env, cwd: os.homedir(), stdio: ["pipe", "pipe", "pipe"] });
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
      if (run.watch) clearInterval(run.watch);
      run.done = true;
      run.code = run.signedIn ? 0 : code;
      run.output += run.signedIn ? "\n✓ Signed in.\n" : code === 0 ? "\n✓ Done.\n" : `\nStopped (exit ${code}).\n`;
      this.emit(id, { output: run.output, done: true, code: run.code, signedIn: !!run.signedIn });
    });
    // Some tools (Gemini) go on into a chat after signing in; stop them once the sign-in is saved.
    if (signIn) agentStatus(agentID).then((before) => {
      if (before.signedIn === true || run.done) return;
      let checking = false;
      run.watch = setInterval(async () => {
        if (checking || run.done) return;
        checking = true;
        try {
          if ((await agentStatus(agentID)).signedIn === true) {
            run.signedIn = true;
            clearInterval(run.watch);
            setTimeout(() => { if (!run.done) child.kill(); }, 1500);
          }
        } catch {}
        checking = false;
      }, 3000);
    }).catch(() => {});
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

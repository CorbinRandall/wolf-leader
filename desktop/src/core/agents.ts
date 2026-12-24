// The AI tools Wolf Leader can run, and how to find them on this computer.
// The list follows the Mac app's (which follows the agents t3code supports).
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type AgentProtocol = "claude" | "codex" | "acp";

export interface AgentKind {
  id: string;
  name: string;
  company: string;
  binary: string;
  args: string[];
  proto: AgentProtocol;
  /** How to install or sign in, shown when the tool isn't found. */
  installHint: string;
}

export const AGENTS: AgentKind[] = [
  { id: "claude", name: "Claude", company: "Anthropic", binary: "claude", args: [], proto: "claude",
    installHint: "Install Claude Code, then run `claude` once to sign in." },
  { id: "codex", name: "Codex", company: "OpenAI", binary: "codex", args: ["app-server"], proto: "codex",
    installHint: "Install the Codex CLI, then run `codex login`." },
  { id: "gemini", name: "Gemini", company: "Google", binary: "gemini", args: ["--experimental-acp"], proto: "acp",
    installHint: "Install the Gemini CLI (npm i -g @google/gemini-cli), then run `gemini` once to sign in." },
  { id: "grok", name: "Grok", company: "xAI", binary: "grok", args: ["--permission-mode", "default", "agent", "stdio"], proto: "acp",
    installHint: "Install the Grok CLI, then sign in." },
  { id: "cursor", name: "Cursor", company: "Anysphere", binary: "cursor-agent", args: ["acp"], proto: "acp",
    installHint: "Install the Cursor CLI (curl https://cursor.com/install -fsS | bash), then run `cursor-agent login`." },
  { id: "opencode", name: "OpenCode", company: "SST", binary: "opencode", args: ["acp"], proto: "acp",
    installHint: "Install OpenCode, then run `opencode auth login`." },
  { id: "kiro", name: "Kiro", company: "Amazon", binary: "kiro-cli", args: ["acp", "--agent-engine=v3", "--auth-method=cli"], proto: "acp",
    installHint: "Install the Kiro CLI, then run `kiro-cli login`." },
  { id: "fx", name: "Fx", company: "Fx", binary: "fx", args: ["acp"], proto: "acp", installHint: "Install the fx CLI, then sign in." },
  { id: "copilot", name: "Copilot", company: "GitHub", binary: "copilot", args: ["--acp"], proto: "acp",
    installHint: "Install the GitHub Copilot CLI (npm i -g @github/copilot), then sign in." },
];

export const agentByID = (id: string) => AGENTS.find((a) => a.id === id);

/** Apps opened from the desktop get a bare PATH, so look in the usual places too. */
export function searchDirs(): string[] {
  const home = os.homedir();
  const dirs: string[] = [];
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    dirs.push(
      path.join(home, ".local", "bin"), path.join(appData, "npm"), path.join(local, "Programs", "claude"),
      path.join(home, ".bun", "bin"), path.join(local, "pnpm"), path.join(home, "scoop", "shims"),
      path.join(local, "Microsoft", "WinGet", "Links"), path.join(home, ".opencode", "bin"), path.join(home, ".volta", "bin"),
    );
  } else {
    dirs.push(
      `${home}/.local/bin`, `${home}/.npm-global/bin`, `${home}/.bun/bin`, `${home}/.opencode/bin`, `${home}/.claude/local`,
      `${home}/.volta/bin`, `${home}/Library/pnpm`, `${home}/.yarn/bin`, `${home}/.asdf/shims`, `${home}/.kiro/bin`,
      "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin",
    );
    // Node version managers put npm-installed CLIs next to node.
    const nvm = `${home}/.nvm/versions/node`;
    try {
      for (const v of fs.readdirSync(nvm).sort().reverse()) dirs.push(`${nvm}/${v}/bin`);
    } catch {}
  }
  // Where `npm install -g` puts tools when the prefix is moved (the server keeps it in its data folder).
  const prefix = process.env.NPM_CONFIG_PREFIX || process.env.npm_config_prefix;
  if (prefix) dirs.unshift(path.join(prefix, process.platform === "win32" ? "" : "bin"));
  const inherited = (process.env.PATH || "").split(path.delimiter);
  const seen = new Set<string>();
  return [...dirs, ...inherited].filter((d) => d && !seen.has(d) && seen.add(d));
}

export const searchPath = () => searchDirs().join(path.delimiter);

export function findTool(binary: string): string | null {
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of searchDirs()) {
    for (const ext of exts) {
      const candidate = path.join(dir, binary + ext);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {}
    }
  }
  return null;
}

export function toolEnv(): NodeJS.ProcessEnv {
  // Tells the tools' own Wolf Leader hooks (installed for using them outside the app) that this
  // chat is Wolf Leader's: it saves itself and already has its context.
  return { ...process.env, PATH: searchPath(), WOLF_LEADER_IN_APP: "1" };
}

export interface FoundAgent extends AgentKind {
  found: boolean;
  path?: string | null;
}

export function scanAgents(): FoundAgent[] {
  return AGENTS.map((a) => {
    const found = findTool(a.binary);
    return { ...a, found: found !== null, path: found };
  });
}

function run(executable: string, args: string[], timeoutMs = 15_000): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(executable, args, { env: toolEnv(), timeout: timeoutMs, maxBuffer: 1 << 20 }, (error: any, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, output: `${stdout}${stderr}` });
    });
  });
}

/** Is this tool signed in where it runs? null when the tool can't say. */
export async function agentStatus(id: string): Promise<{ signedIn: boolean | null; detail: string }> {
  const agent = agentByID(id);
  const executable = agent ? findTool(agent.binary) : null;
  if (!agent || !executable) return { signedIn: false, detail: "Not installed." };
  if (id === "claude") {
    const reply = await run(executable, ["auth", "status"]);
    try {
      const status = JSON.parse(reply.output.slice(reply.output.indexOf("{")));
      if (process.env.ANTHROPIC_API_KEY) return { signedIn: true, detail: "Uses an Anthropic API key." };
      return { signedIn: !!status.loggedIn, detail: status.loggedIn ? `Signed in${status.email ? ` as ${status.email}` : ""}.` : "Sign in needed." };
    } catch {
      return { signedIn: null, detail: oneLineText(reply.output) };
    }
  }
  if (id === "codex") {
    const reply = await run(executable, ["login", "status"]);
    return { signedIn: reply.code === 0, detail: oneLineText(reply.output) || (reply.code === 0 ? "Signed in." : "Sign in needed.") };
  }
  if (id === "gemini") {
    if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return { signedIn: true, detail: "Uses a Gemini API key." };
    const signed = fs.existsSync(path.join(os.homedir(), ".gemini", "oauth_creds.json"));
    return { signedIn: signed, detail: signed ? "Signed in with Google." : "Sign in needed." };
  }
  if (id === "cursor") {
    if (process.env.CURSOR_API_KEY) return { signedIn: true, detail: "Uses a Cursor API key." };
    const reply = await run(executable, ["status"]);
    const text = oneLineText(reply.output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ""));
    const out = /not (logged|signed) in/i.test(text);
    return { signedIn: !out && /logged in|signed in|@/i.test(text), detail: text || (out ? "Sign in needed." : "Found.") };
  }
  if (id === "grok") {
    const signed = fs.existsSync(path.join(os.homedir(), ".grok", "auth.json")) || !!process.env.XAI_API_KEY;
    return { signedIn: signed, detail: signed ? "Signed in." : "Sign in needed." };
  }
  return { signedIn: null, detail: "Found." };
}

const oneLineText = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 200);

let codexCache: { at: number; models: any[] } | null = null;
/** The models this Codex account offers, each with the efforts it supports (from `codex app-server`). */
export async function codexModels(stateDir: string): Promise<any[]> {
  if (codexCache && Date.now() - codexCache.at < 10 * 60_000) return codexCache.models;
  const executable = findTool("codex");
  if (!executable) return [];
  const { JSONLines, JSONRPCPeer } = await import("./process");
  const peer = new JSONRPCPeer(new JSONLines(executable, ["app-server"], stateDir), false);
  try {
    await peer.request("initialize", { clientInfo: { name: "wolf-leader", title: "Wolf Leader", version: "3" } }, 20_000);
    peer.notify("initialized");
    const listed = await peer.request("model/list", {}, 20_000);
    const rows: any[] = listed?.data ?? listed?.models ?? [];
    const models = rows.filter((r) => !r?.hidden).map((r) => ({
      id: r.id ?? r.model, label: r.displayName ?? r.display_name ?? r.id ?? r.model, isDefault: !!r.isDefault,
      efforts: (r.supportedReasoningEfforts ?? []).map((e: any) => (typeof e === "string" ? e : e?.reasoningEffort ?? e?.effort)).filter(Boolean),
    })).filter((m) => m.id);
    codexCache = { at: Date.now(), models };
    return models;
  } catch {
    return [];
  } finally {
    peer.process.stop();
  }
}

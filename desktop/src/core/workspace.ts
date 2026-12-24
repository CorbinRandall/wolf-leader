// Every project's files live in the git store the hub keeps for it (`wolf-leader/git/<slug>.git`).
// Wolf Leader keeps its own working copy of each project for the agents: it brings in the latest
// before a chat's turn and sends the agents' changes back after it, as the Mac app does.
// On the server the store is a folder on the same machine; elsewhere it is reached over SSH.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Hub } from "./hub";
import { oneLine } from "./util";

function git(args: string[], cwd: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile("git", args, {
      cwd, timeout: 120_000, maxBuffer: 8 << 20,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o ClearAllForwardings=yes -o BatchMode=yes -o ConnectTimeout=10" },
    }, (error: any, stdout, stderr) => resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, output: `${stdout}${stderr}` }));
  });
}

/** The project's git store as this machine can reach it, or null. */
async function remoteFor(hub: Hub, slug: string): Promise<string | null> {
  let reply: any;
  try {
    reply = await hub.request("POST", `/api/projects/by-slug/${encodeURIComponent(slug)}/repo`, { client_os: process.platform }, 30_000);
  } catch {
    return null;
  }
  const candidates = [reply?.hub, reply?.client].filter((p): p is string => typeof p === "string" && !!p);
  for (const p of [...candidates]) if (p.startsWith("/srv/wolf/")) candidates.push("/srv/content/" + p.slice("/srv/wolf/".length));
  for (const p of candidates) if (fs.existsSync(p)) return p;
  return null;
}

/** Get the project's copy up to date. Returns a short note when something didn't work; the chat
 *  still runs, on the copy this machine has. */
export async function prepare(hub: Hub, slug: string, folder: string): Promise<string | null> {
  fs.mkdirSync(path.dirname(folder), { recursive: true });
  const remote = await remoteFor(hub, slug);
  const hasRepo = fs.existsSync(path.join(folder, ".git"));
  if (!remote) {
    fs.mkdirSync(folder, { recursive: true });
    return hasRepo ? null : "Couldn't reach the project's files on the server, so this chat works in a fresh folder for now.";
  }
  if (hasRepo) {
    await git(["remote", "set-url", "origin", remote], folder);
    const pull = await git(["pull", "--ff-only", "--quiet"], folder);
    if (pull.code !== 0 && !/no such ref|couldn't find remote ref|no tracking information/i.test(pull.output)) {
      return `Couldn't bring in the latest changes: ${oneLine(pull.output, 200)}`;
    }
    return null;
  }
  if (fs.existsSync(folder) && fs.readdirSync(folder).length) {
    await git(["init", "--quiet", "--initial-branch=main"], folder);
    await git(["remote", "add", "origin", remote], folder);
    await git(["pull", "--ff-only", "--quiet", "origin", "main"], folder);
    return null;
  }
  const clone = await git(["clone", "--quiet", remote, folder], path.dirname(folder));
  if (clone.code !== 0) {
    fs.mkdirSync(folder, { recursive: true });
    return `Couldn't copy the project from the server: ${oneLine(clone.output, 200)}`;
  }
  return null;
}

/** Commit what the agent changed and send it back. Returns a note when it couldn't. */
export async function sync(folder: string, message: string): Promise<string | null> {
  if (!fs.existsSync(path.join(folder, ".git"))) return null;
  const hadCommits = (await git(["rev-parse", "--verify", "--quiet", "HEAD"], folder)).code === 0;
  const status = await git(["status", "--porcelain"], folder);
  if (status.output.trim()) {
    await git(["add", "-A"], folder);
    const commit = await git(["commit", "--quiet", "-m", message], folder);
    if (commit.code !== 0) return `Couldn't save the agent's changes: ${oneLine(commit.output, 200)}`;
  }
  if (!hadCommits && (await git(["rev-parse", "--verify", "--quiet", "HEAD"], folder)).code !== 0) return null;
  const ahead = await git(["rev-list", "--count", "@{u}..HEAD"], folder);
  if (ahead.code === 0 && ahead.output.trim() === "0") return null;
  let push = await git(["push", "--quiet", "-u", "origin", "HEAD"], folder);
  if (push.code !== 0) {
    const rebase = await git(["pull", "--rebase", "--quiet"], folder);
    if (rebase.code !== 0) {
      await git(["rebase", "--abort"], folder);
      return "The server has newer changes that clash with this chat's. They're kept here; nothing was overwritten.";
    }
    push = await git(["push", "--quiet", "-u", "origin", "HEAD"], folder);
  }
  return push.code === 0 ? null : `Couldn't send the changes to the server: ${oneLine(push.output, 200)}`;
}

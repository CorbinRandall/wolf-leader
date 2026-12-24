// Wolf Leader in a browser: the app's screens and core, served from the server that holds the hub.
// The AI tools run here, next to the projects' files; the browser is only the window.
//
//   WOLF_HUB_URL      the hub as this server reaches it (default http://127.0.0.1:6971)
//   WOLF_MCP_URL      the hub's MCP address, if it isn't the hub's port + 1
//   WOLF_LEADER_HOME  where chats, settings and project copies live (default ~/.wolf-leader-web)
//   WOLF_WEB_USERS    Tailscale logins allowed in (comma separated); empty lets anyone who can reach it
//   WOLF_WEB_FALLBACK where to send everyone else who opens / (e.g. the hub's own page); otherwise 403
//   WOLF_WEB_PORT / WOLF_WEB_HOST   where to listen (default 127.0.0.1:6977)
//   WOLF_PERSON       whose profile chats start with, until it's changed in Settings
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chatList, makeHandlers, snapshot, type Handlers } from "../core/handlers";
import { Store } from "../core/store";

const PORT = Number(process.env.WOLF_WEB_PORT || 6977);
const HOST = process.env.WOLF_WEB_HOST || "127.0.0.1";
const HOME = process.env.WOLF_LEADER_HOME || path.join(os.homedir(), ".wolf-leader-web");
// Tells the core it runs headless on a server, where nobody answers a tool's prompts in a terminal.
process.env.WOLF_WEB = "1";
const USERS = (process.env.WOLF_WEB_USERS || "").split(",").map((u) => u.trim().toLowerCase()).filter(Boolean);
const FALLBACK = (process.env.WOLF_WEB_FALLBACK || "").trim();
const DIST = path.resolve(__dirname);
const UPLOADS = path.join(HOME, "uploads");
const MAX_UPLOAD = 60 * 1024 * 1024;

const version = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIST, "..", "package.json"), "utf8")).version;
  } catch {
    return "web";
  }
})();

const store = new Store(HOME, {
  hubURL: process.env.WOLF_HUB_URL || "http://127.0.0.1:6971",
  mcpURL: process.env.WOLF_MCP_URL || undefined,
  deviceName: process.env.WOLF_DEVICE_NAME || "Wolf Leader server",
  gitWorkspaces: process.env.WOLF_GIT_WORKSPACES !== "0",
});
if (process.env.WOLF_PERSON && !store.config.person) store.setConfig({ person: process.env.WOLF_PERSON });

// ---------------------------------------------------------------- updates
const listeners = new Set<http.ServerResponse>();
function send(channel: string, payload: any): void {
  const frame = `event: ${channel}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of listeners) res.write(frame);
}
const pending = new Map<string, NodeJS.Timeout>();
store.onChat = (snap) => {
  const id = snap.record.id;
  if (pending.has(id)) return;
  pending.set(id, setTimeout(() => {
    pending.delete(id);
    const current = snapshot(store, id);
    if (current) send("chat", current);
    send("list", chatList(store));
  }, 80));
};
store.onList = () => send("list", chatList(store));

const handlers: Handlers = {
  ...makeHandlers(store, {
    version, platform: "web", host: "web", locked: ["hubURL"], commit: process.env.WOLF_COMMIT || "",
  }, send),
  // Files come from the browser as uploads (see /app/upload); these are the browser's own.
  "files.pick": () => [],
  "open.external": () => undefined,
  "export.all": () => "wolf-leader-export.zip",
};

// ---------------------------------------------------------------- helpers
function allowed(req: http.IncomingMessage): string | null {
  if (!USERS.length) return "";
  const login = String(req.headers["tailscale-user-login"] || "").toLowerCase();
  return USERS.includes(login) ? login : null;
}

function json(res: http.ServerResponse, status: number, body: any): void {
  const text = JSON.stringify(body ?? null);
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(text);
}

function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("That file is too big."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".map": "application/json", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8",
};

function serveFile(res: http.ServerResponse, file: string, cache = "no-cache"): void {
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) {
      res.writeHead(404).end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "Content-Length": stat.size, "Cache-Control": cache });
    fs.createReadStream(file).pipe(res);
  });
}

/** The screens' page, with the browser's door to the core in place of Electron's. */
function page(): string {
  const html = fs.readFileSync(path.join(DIST, "index.html"), "utf8");
  const stamp = (name: string) => `${version}-${Math.round(fs.statSync(path.join(DIST, name)).mtimeMs).toString(36)}`;
  return html
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta name="viewport" content="width=device-width, initial-scale=1">`)
    .replace(`href="styles.css"`, `href="/app/styles.css?v=${stamp("styles.css")}"`)
    .replace(`<script src="ui.js"></script>`, `<script src="/app/web.js?v=${stamp("web.js")}"></script>\n<script src="/app/ui.js?v=${stamp("ui.js")}"></script>`);
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  if (url.pathname === "/app/health") return json(res, 200, { ok: true, version, hub: await store.hub.healthy() });
  const who = allowed(req);
  if (who === null) {
    if (FALLBACK && req.method === "GET" && url.pathname === "/") {
      res.writeHead(302, { Location: FALLBACK + url.search });
      res.end();
      return;
    }
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Wolf Leader: this address is only for the server's owner. Ask them to add your Tailscale login to WOLF_WEB_USERS.");
    return;
  }
  // State-changing requests come only from the app's own page (no other site can set this header).
  const fromApp = req.headers["x-wolf"] === "1";
  try {

    if (url.pathname === "/app/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
      res.write(`retry: 2000\n\n`);
      listeners.add(res);
      const ping = setInterval(() => res.write(`: ping\n\n`), 25_000);
      req.on("close", () => {
        clearInterval(ping);
        listeners.delete(res);
      });
      return;
    }

    if (url.pathname === "/app/rpc" && req.method === "POST") {
      if (!fromApp) return json(res, 403, { error: "Not from the app." });
      const body = JSON.parse((await readBody(req, 4 * 1024 * 1024)).toString("utf8") || "{}");
      const handler = handlers[body.name];
      if (!handler) return json(res, 404, { error: `Unknown request: ${body.name}` });
      try {
        const result = await handler(...(Array.isArray(body.args) ? body.args : []));
        return json(res, 200, { result: result ?? null });
      } catch (error: any) {
        return json(res, 200, { error: String(error?.message ?? error), status: error?.status, body: error?.body });
      }
    }

    if (url.pathname === "/app/upload" && req.method === "POST") {
      if (!fromApp) return json(res, 403, { error: "Not from the app." });
      const name = path.basename(url.searchParams.get("name") || "file").replace(/[^\w.\- ()]+/g, "_").slice(0, 120) || "file";
      const data = await readBody(req, MAX_UPLOAD);
      const dir = path.join(UPLOADS, new Date().toISOString().slice(0, 10), crypto.randomUUID().slice(0, 8));
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, name);
      fs.writeFileSync(target, data);
      return json(res, 200, { path: target });
    }

    if (url.pathname === "/app/file") {
      const wanted = path.resolve(url.searchParams.get("path") || "");
      if (!wanted.startsWith(UPLOADS + path.sep)) return json(res, 403, { error: "Only uploaded files can be shown." });
      return serveFile(res, wanted);
    }

    if (url.pathname === "/app/export.zip") {
      const reply = await fetch(store.hub.url("/api/export.zip"), { signal: AbortSignal.timeout(600_000) });
      if (!reply.ok || !reply.body) return json(res, 502, { error: "The hub couldn't make the export." });
      const stamp = new Date().toISOString().slice(0, 10);
      res.writeHead(200, { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="wolf-leader-export-${stamp}.zip"` });
      const reader = reply.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
      res.end();
      return;
    }

    const asset = url.pathname.match(/^\/app\/(ui\.js|web\.js|styles\.css|ui\.js\.map|web\.js\.map|icon\.svg)$/);
    if (asset) return serveFile(res, path.join(DIST, asset[1]), url.searchParams.has("v") ? "public, max-age=31536000, immutable" : "no-cache");

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/app" || url.pathname.startsWith("/app/"))) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(page());
      return;
    }
    res.writeHead(404).end("Not found");
  } catch (error: any) {
    if (!res.headersSent) json(res, 500, { error: String(error?.message ?? error) });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Wolf Leader web on http://${HOST}:${PORT} (hub ${store.config.hubURL}, data ${HOME}${USERS.length ? `, users ${USERS.join(", ")}` : ""})`);
});

store.refresh().then(() => store.pruneEmpty()).catch(() => {});
setInterval(() => store.pull().then(() => send("list", chatList(store))).catch(() => {}), 20_000);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    store.stopAll();
    process.exit(0);
  });
}

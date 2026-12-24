// In a browser, the screens reach the core over HTTP instead of Electron's bridge: requests go to
// /app/rpc, updates arrive on one event stream, and files are uploaded to the server.
type Listener = (payload: any) => void;
const listeners = new Map<string, Set<Listener>>();
let stream: EventSource | null = null;

function connect(): void {
  stream = new EventSource("/app/events");
  for (const channel of listeners.keys()) watch(channel);
  stream.onerror = () => {
    // The browser reconnects by itself; tell the screens so they can refresh what they show.
    for (const fn of listeners.get("offline") ?? []) fn(null);
  };
  stream.onopen = () => {
    for (const fn of listeners.get("online") ?? []) fn(null);
  };
}

const watched = new Set<string>();
function watch(channel: string): void {
  if (!stream || watched.has(channel) || channel === "offline" || channel === "online") return;
  watched.add(channel);
  stream.addEventListener(channel, (event: MessageEvent) => {
    let payload: any = null;
    try {
      payload = JSON.parse(event.data);
    } catch {}
    for (const fn of listeners.get(channel) ?? []) fn(payload);
  });
}

class RemoteError extends Error {
  constructor(message: string, public status?: number, public body?: any) {
    super(message);
  }
}

async function call(name: string, ...args: any[]): Promise<any> {
  if (name === "files.pick") return pick();
  if (name === "open.external") {
    if (/^https?:\/\//.test(args[0])) window.open(args[0], "_blank", "noopener");
    return;
  }
  if (name === "export.all") {
    const a = document.createElement("a");
    a.href = "/app/export.zip";
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return "the export";
  }
  const reply = await fetch("/app/rpc", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Wolf": "1" },
    body: JSON.stringify({ name, args }),
  });
  if (reply.status === 403) throw new RemoteError("This browser isn't allowed in. Sign in to Tailscale as the server's owner.");
  const data = await reply.json().catch(() => ({ error: `The server answered with HTTP ${reply.status}.` }));
  if (data.error) throw new RemoteError(data.error, data.status, data.body);
  return data.result;
}

async function upload(files: File[]): Promise<string[]> {
  const out: string[] = [];
  for (const file of files) {
    const reply = await fetch(`/app/upload?name=${encodeURIComponent(file.name || "pasted.png")}`, {
      method: "POST", headers: { "X-Wolf": "1", "Content-Type": "application/octet-stream" }, body: file,
    });
    const data = await reply.json().catch(() => ({}));
    if (!reply.ok || !data.path) throw new Error(data.error || "Couldn't upload that file.");
    out.push(data.path);
  }
  return out;
}

function pick(): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.style.display = "none";
    input.onchange = () => {
      const files = [...(input.files ?? [])];
      input.remove();
      upload(files).then(resolve, reject);
    };
    // Closing the chooser without a choice: nothing picked.
    window.addEventListener("focus", () => setTimeout(() => { if (!input.files?.length) { input.remove(); resolve([]); } }, 800), { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

(window as any).wolf = {
  host: "web",
  call,
  on(channel: string, listener: Listener) {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)!.add(listener);
    watch(channel);
    return () => listeners.get(channel)?.delete(listener);
  },
  upload,
  fileURL: (p: string) => `/app/file?path=${encodeURIComponent(p)}`,
};
connect();

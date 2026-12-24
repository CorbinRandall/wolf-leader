// The requests the screens can make of the core, whoever hosts it: the Electron window or the
// web server that serves the same screens to a browser. Each host adds its own few (picking
// files, opening links) on top of these.
import { Store } from "./store";
import { agentStatus, codexModels } from "./agents";
import { canInstall, canSignIn, Terminals } from "./terminal";

export type Send = (channel: string, payload: any) => void;
export type Handlers = Record<string, (...args: any[]) => any>;

export interface HostInfo {
  version: string;
  platform: string;
  /** "desktop" (Electron) or "web" (served from a server to a browser). */
  host: "desktop" | "web";
  /** Settings the host fixes, so the screens show them read-only (the web server's hub address). */
  locked?: string[];
  commit?: string;
}

export function chatList(store: Store) {
  return [...store.records.values()]
    .sort((a, b) => b.updated - a.updated)
    .map((r) => ({
      id: r.id, title: r.title, agentID: r.agentID, projectID: r.projectID ?? null, projectName: r.projectName ?? null,
      updated: r.updated, messages: r.items.filter((i) => i.kind === "user").length,
      running: store.isRunning(r.id),
      needsYou: store.isRunning(r.id) && r.items.some((i) => i.kind === "approval" && i.status === "pending"),
      device: r.agentDevice ?? null,
      activeDevice: r.activeDevice && (r.activeUntil ?? 0) > Date.now() / 1000 - 978307200 ? r.activeDevice : null,
      saveState: store.saveState(r.id),
    }));
}

/** What a chat screen needs about one chat. */
export function snapshot(store: Store, id: string) {
  const session = store.session(id);
  return session ? { record: session.record, busy: session.busy, awaiting: !!session.awaitingID, saveState: store.saveState(id) } : null;
}

export function makeHandlers(store: Store, host: HostInfo, send: Send): Handlers {
  const terminals = new Terminals((id, payload) => send("term", { id, ...payload }));
  const state = async () => ({
    version: host.version, platform: host.platform, host: host.host, locked: host.locked ?? [], commit: host.commit ?? "",
    config: { ...store.config, hubURL: store.config.hubURL, hubDisplay: store.hub.display, mcpDisplay: store.hub.mcpURL().split("/k/")[0] },
    agents: store.agents.map((a: any) => ({ ...a, canInstall: canInstall(a.id), canSignIn: canSignIn(a.id) })), rules: store.rules, hubOK: await store.hub.healthy(), chats: chatList(store),
  });
  return {
    state,
    refresh: async () => {
      await store.refresh();
      return state();
    },
    "hub.get": (p: string) => store.hub.get(p, 60_000),
    "hub.request": (method: string, p: string, body?: any) => store.hub.request(method, p, body, 120_000),
    "hub.health": () => store.hub.healthy(),
    "hub.mcpOK": () => store.hub.mcpHealthy(),
    "config.set": (changes: any) => {
      for (const key of host.locked ?? []) delete changes?.[key];
      store.setConfig(changes);
      return state();
    },
    "chat.get": (id: string) => snapshot(store, id),
    "chat.start": (fresh: any, text: string, files: string[] = []) => {
      const session = store.create(fresh);
      session.send(text, files);
      send("list", chatList(store));
      return session.record.id;
    },
    "chat.send": (id: string, text: string, files: string[] = []) => store.session(id)?.send(text, files),
    "chat.answer": (id: string, item: string, allow: boolean, always = false) => store.session(id)?.answer(item, allow, always),
    "chat.reply": (id: string, item: string, text: string) => store.session(id)?.reply(item, text),
    "chat.stop": (id: string) => store.session(id)?.interrupt(),
    "chat.set": (id: string, changes: any) => store.session(id)?.set(changes),
    "chat.switchAgent": (id: string, agentID: string) => store.session(id)?.switchAgent(agentID),
    "chat.attach": (id: string, project: any) => store.session(id)?.attach(project),
    "chat.rename": (id: string, title: string) => store.session(id)?.rename(title),
    "chat.remove": (id: string) => store.remove(id),
    "chat.import": (hubChatID: string, agentID: string) => store.importHubChat(hubChatID, agentID),
    "agents.scan": async () => {
      store.rescan();
      return state();
    },
    "agents.status": (id: string) => agentStatus(id),
    "agents.models": (id: string) => (id === "codex" ? codexModels(store.dir) : null),
    "term.start": (kind: string, agentID: string) => terminals.start(kind, agentID),
    "term.input": (id: string, text: string, raw = false) => terminals.input(id, text, raw),
    "term.stop": (id: string) => terminals.stop(id),
    "term.get": (id: string) => terminals.get(id),
    "keys.get": () => store.apiKeys(),
    "keys.set": (name: string, value: string) => store.setApiKey(name, value),
  };
}

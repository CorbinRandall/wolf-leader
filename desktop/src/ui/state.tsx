// What every screen shares: the app's state from the core, the hub's projects, where you are
// (kept in the address bar, so back, forward and links work), and the chat deck.
import { useEffect, useRef, useState } from "react";
import { APPLE, call, isOpen, oneLine } from "./kit";

export type Page = "home" | "chat" | "chats" | "projects" | "project" | "search" | "library" | "settings";
export interface Route { page: Page; id?: string; tab?: string; q?: string; project?: any; newProject?: boolean }
export interface AppState {
  version: string; platform: string; host?: "desktop" | "web"; locked?: string[]; commit?: string;
  config: any; agents: any[]; rules: any; hubOK: boolean; chats: any[];
}

// ------------------------------------------------------------------ routes
export function routeFromURL(): Route {
  const q = new URLSearchParams(location.search);
  // The hub's old page linked its views as ?tab=…; those keep working.
  const legacy: Record<string, Route> = {
    kanban: { page: "projects", tab: "board" }, projects: { page: "projects", tab: "all" }, skills: { page: "library", tab: "skills" },
    home: { page: "projects", tab: "focus" }, setup: { page: "settings", tab: "hub" },
  };
  const page = q.get("page") as Page | null;
  if (!page && q.get("tab") && legacy[q.get("tab")!]) return legacy[q.get("tab")!];
  return { page: page ?? "home", id: q.get("id") ?? undefined, tab: q.get("tab") ?? undefined, q: q.get("q") ?? undefined };
}

export function urlFor(r: Route): string {
  const q = new URLSearchParams();
  if (r.page !== "home") q.set("page", r.page);
  if (r.id) q.set("id", r.id);
  if (r.tab) q.set("tab", r.tab);
  if (r.q) q.set("q", r.q);
  const s = q.toString();
  return location.pathname + (s ? `?${s}` : "");
}

// --------------------------------------------------------------- the data
export function useApp() {
  const [app, setApp] = useState<AppState | null>(null);
  const [projects, setProjects] = useState<any[]>([]);
  const [progress, setProgress] = useState<Record<number, any>>({});
  const [columns, setColumns] = useState<any[]>([]);
  const [owners, setOwners] = useState<string[]>([]);
  const loadProjects = async () => {
    const [p, g, k, o] = await Promise.all([
      call("hub.get", "/api/projects?limit=500").catch(() => null), call("hub.get", "/api/progress").catch(() => null),
      call("hub.get", "/api/kanban/columns").catch(() => null), call("hub.get", "/api/owners").catch(() => null),
    ]);
    if (p?.projects) setProjects(p.projects);
    if (g?.projects) setProgress(Object.fromEntries(g.projects.map((x: any) => [x.project_id ?? x.id, x])));
    if (k?.columns) setColumns(k.columns);
    if (o?.owners) setOwners(o.owners);
  };
  const reload = async () => {
    setApp(await call("refresh").catch(() => call("state")));
    await loadProjects();
  };
  useEffect(() => {
    call("state").then(setApp);
    reload();
    const offList = window.wolf.on("list", (chats) => setApp((a) => (a ? { ...a, chats } : a)));
    const offOnline = window.wolf.on("online", () => call("state").then(setApp).catch(() => {}));
    const timer = setInterval(async () => {
      const s = await call("state").catch(() => null);
      if (s) setApp(s);
    }, 30_000);
    const projectTimer = setInterval(() => loadProjects().catch(() => {}), 120_000);
    return () => {
      offList();
      offOnline();
      clearInterval(timer);
      clearInterval(projectTimer);
    };
  }, []);
  return { app, setApp, projects, progress, columns, owners, reload, loadProjects };
}

// ------------------------------------------------------------------- deck
/** Chats open side by side, plus empty new-chat columns at the end, as on the Mac. */
export function useDeck() {
  const read = (key: string, fallback: any) => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "") ?? fallback;
    } catch {
      return fallback;
    }
  };
  const [open, setOpenRaw] = useState<string[]>(() => read("wl.deck.open", []));
  const [drafts, setDraftsRaw] = useState<string[]>(() => read("wl.deck.drafts", ["launch"]));
  const [focus, setFocus] = useState<string | null>(null);
  const setOpen = (fn: (o: string[]) => string[]) => setOpenRaw((o) => { const n = fn(o); localStorage.setItem("wl.deck.open", JSON.stringify(n)); return n; });
  const setDrafts = (fn: (o: string[]) => string[]) => setDraftsRaw((o) => { const n = fn(o); localStorage.setItem("wl.deck.drafts", JSON.stringify(n)); return n; });
  return {
    open, drafts, focus, setFocus,
    openChat(id: string) {
      setOpen((o) => (o.includes(id) ? o : [...o, id]));
      setFocus(id);
    },
    close(id: string) {
      setOpen((o) => o.filter((x) => x !== id));
    },
    /** Replace a new-chat column with the chat it became. */
    became(draft: string, id: string) {
      setDrafts((d) => d.filter((x) => x !== draft));
      setOpen((o) => (o.includes(id) ? o : [...o, id]));
      localStorage.removeItem(draftKey(draft));
      setFocus(id);
    },
    addDraft(): string {
      const id = crypto.randomUUID();
      setDrafts((d) => [...d, id]);
      setFocus(id);
      return id;
    },
    closeDraft(id: string) {
      setDrafts((d) => d.filter((x) => x !== id));
      localStorage.removeItem(draftKey(id));
    },
    prune(known: Set<string>) {
      setOpen((o) => (o.some((id) => !known.has(id)) ? o.filter((id) => known.has(id)) : o));
    },
  };
}
export const draftKey = (id: string) => (id === "launch" ? "wl.home.draft" : `wl.home.draft.${id}`);

export type Deck = ReturnType<typeof useDeck>;
export type Ctx = ReturnType<typeof useApp> & {
  app: AppState; route: Route; go: (r: Route, replace?: boolean) => void; deck: Deck;
  newChat: (project?: any, newProject?: boolean) => void; openChat: (id: string) => void;
};

// ----------------------------------------------------- project helpers
/** Is an agent working in this project, does it need you, or where did it stop. */
export function pulse(ctx: Ctx, project: any): { line: string; state: "needsYou" | "working" | "idle" } {
  const chats = ctx.app.chats.filter((c) => c.projectID === project.id);
  if (chats.some((c) => c.needsYou)) return { line: "Needs your OK", state: "needsYou" };
  if (chats.some((c) => c.running)) return { line: "Working…", state: "working" };
  const pr = ctx.progress[project.id];
  if (pr?.next_step?.text) return { line: "Next: " + oneLine(pr.next_step.text), state: "idle" };
  if (pr?.where_it_stands) return { line: oneLine(pr.where_it_stands), state: "idle" };
  return { line: oneLine(project.description) || "Not started", state: "idle" };
}
export function lastUsed(ctx: Ctx, project: any): number {
  const chat = Math.max(0, ...ctx.app.chats.filter((c) => c.projectID === project.id).map((c) => c.updated + APPLE));
  const hub = Date.parse(ctx.progress[project.id]?.last_session ?? project.updated_at ?? "") / 1000 || 0;
  return Math.max(chat, hub);
}
export const latestChat = (ctx: Ctx, projectID: number) => ctx.app.chats.filter((c) => c.projectID === projectID).sort((a, b) => b.updated - a.updated)[0];
/** Pick the project back up: its latest conversation, or a new one when it has none. */
export function resume(ctx: Ctx, project: any) {
  const chat = latestChat(ctx, project.id);
  if (chat) ctx.openChat(chat.id);
  else ctx.newChat(project);
}
export const refOf = (p: any) => ({ id: p.id, name: p.name, slug: p.slug || String(p.id) });
export const openProjects = (ctx: Ctx) => ctx.projects.filter(isOpen).sort((a, b) => lastUsed(ctx, b) - lastUsed(ctx, a));

/** The sidebar's own order: projects you arranged stay put; ones used since float to the top. */
export function useProjectOrder(ctx: Ctx) {
  const [order, setOrder] = useState<number[]>(() => { try { return JSON.parse(localStorage.getItem("wl.sidebar.projectOrder") ?? "[]"); } catch { return []; } });
  const [savedAt, setSavedAt] = useState<number>(() => Number(localStorage.getItem("wl.sidebar.projectOrderSavedAt") ?? 0));
  const save = (ids: number[]) => {
    const now = Date.now() / 1000;
    localStorage.setItem("wl.sidebar.projectOrder", JSON.stringify(ids));
    localStorage.setItem("wl.sidebar.projectOrderSavedAt", String(now));
    setOrder(ids);
    setSavedAt(now);
  };
  const reset = () => {
    localStorage.removeItem("wl.sidebar.projectOrder");
    localStorage.removeItem("wl.sidebar.projectOrderSavedAt");
    setOrder([]);
    setSavedAt(0);
  };
  const recent = openProjects(ctx);
  let sorted = recent;
  if (order.length) {
    const fresh = recent.filter((p) => lastUsed(ctx, p) > savedAt);
    const placed = order.map((id) => recent.find((p) => p.id === id)).filter(Boolean) as any[];
    const rest = recent.filter((p) => !order.includes(p.id));
    const seen = new Set<number>();
    sorted = [...fresh, ...placed, ...rest].filter((p) => !seen.has(p.id) && seen.add(p.id));
  }
  const move = (id: number, where: "top" | "up" | "down" | "bottom") => {
    const ids = sorted.map((p) => p.id);
    const i = ids.indexOf(id);
    if (i < 0) return;
    ids.splice(i, 1);
    const at = where === "top" ? 0 : where === "bottom" ? ids.length : where === "up" ? Math.max(0, i - 1) : Math.min(ids.length, i + 1);
    ids.splice(at, 0, id);
    save(ids);
  };
  return { sorted, move, reset, save, manual: order.length > 0 };
}

export function useInterval(fn: () => void, ms: number, deps: any[] = []) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    const t = setInterval(() => saved.current(), ms);
    return () => clearInterval(t);
  }, deps);
}

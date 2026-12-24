// The screens. One app for the browser, Windows, Mac and Linux; it follows the Mac app screen for
// screen: projects first in the sidebar, chats side by side in a deck, a project's page, search,
// the library and settings. Where you are is kept in the address bar, so back, forward and links work.
import { createRoot } from "react-dom/client";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { isWeb, oneLine, useLocal } from "./kit";
import { AllChats, ChatDeck } from "./chat";
import { Library } from "./library";
import { ProjectPage } from "./project";
import { Projects, SessionReader } from "./projects";
import { Search } from "./search";
import { applyTheme, Settings } from "./settings";
import { pulse, resume, routeFromURL, urlFor, useApp, useDeck, useProjectOrder, type Ctx, type Route } from "./state";

/** One screen failing shows what went wrong there, instead of blanking the whole app. */
class Guard extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: any) { return { error: String(error?.message ?? error) }; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="page"><div className="notice"><b>This screen hit a problem.</b><p className="sub">{this.state.error}</p>
      <button className="btn" onClick={() => this.setState({ error: null })}>Try again</button></div></div>;
  }
}

// ---------------------------------------------------------------- sidebar
function Sidebar({ ctx, close }: { ctx: Ctx; close: () => void }) {
  const [all, setAll] = useState(false);
  const [showLoose] = useLocal("wl.sidebar.showLoose", true);
  const [menu, setMenu] = useState<{ x: number; y: number; project: any } | null>(null);
  const order = useProjectOrder(ctx);
  useEffect(() => {
    const reset = () => order.reset();
    window.addEventListener("wl-order", reset);
    return () => window.removeEventListener("wl-order", reset);
  }, []);
  useEffect(() => {
    if (!menu) return;
    const off = () => setMenu(null);
    window.addEventListener("mousedown", off);
    return () => window.removeEventListener("mousedown", off);
  }, [menu]);
  const r = ctx.route;
  const focusChat = ctx.app.chats.find((c) => c.id === ctx.deck.focus);
  const current = r.page === "project" ? Number(r.id) : r.page === "home" || r.page === "chat" ? focusChat?.projectID : null;
  const open = order.sorted;
  const shown = all ? open : open.filter((p, i) => i < 7 || p.id === current || pulse(ctx, p).state !== "idle");
  const loose = ctx.app.chats.filter((c) => c.projectID == null);
  const go = (route: Route) => { ctx.go(route); close(); };
  const item = (label: string, icon: string, active: boolean, onClick: () => void, extra?: ReactNode) => (
    <div className={`nav ${active ? "on" : ""}`} onClick={onClick}><span className="ico">{icon}</span><span className="grow">{label}</span>{extra}</div>
  );
  const deckCount = ctx.deck.open.length;
  return (
    <aside className={`sidebar ${ctx.app.platform}`}>
      <div className="brand"><span className="mark">◭</span> WOLF LEADER</div>
      {deckCount ? item("Chats", "▦", r.page === "home" || r.page === "chat", () => go({ page: "home" }), <span className="badge">{deckCount}</span>) : null}
      {item("New chat", "✎", !deckCount && (r.page === "home" || r.page === "chat"), () => { ctx.newChat(); close(); })}
      {item("Search", "⌕", r.page === "search", () => go({ page: "search" }))}
      <div className="side-title">Projects{order.manual ? <span className="link tiny" onClick={() => order.reset()} title="Back to most recently used first">Sort by recent</span> : null}</div>
      <div className="side-scroll">
        {shown.map((p) => {
          const s = pulse(ctx, p);
          const chats = ctx.app.chats.filter((c) => c.projectID === p.id).sort((a, b) => b.updated - a.updated).slice(0, 4);
          const here = p.id === current;
          return (
            <div key={p.id}>
              <div className={`nav two ${here && r.page === "project" ? "on" : ""}`} title={p.name}
                onClick={() => go({ page: "project", id: String(p.id) })}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, project: p }); }}>
                <div className="grow min0">
                  <div className="ellip">{p.name}</div>
                  <div className={`sub ellip ${s.state !== "idle" ? "live" : ""}`}>{s.line}</div>
                </div>
                {s.state === "needsYou" ? <span className="dot" title="Waiting for your OK" /> : s.state === "working" ? <span className="spin" title="Working" /> : null}
                <span className="nav-more" title="More" onClick={(e) => { e.stopPropagation(); const b = (e.target as HTMLElement).getBoundingClientRect(); setMenu({ x: b.left, y: b.bottom, project: p }); }}>⋯</span>
              </div>
              {here || chats.some((c) => ctx.deck.open.includes(c.id)) ? chats.map((c) => (
                <div key={c.id} className={`nav sub-chat ${ctx.deck.focus === c.id && (r.page === "home" || r.page === "chat") ? "on" : ""}`} onClick={() => { ctx.openChat(c.id); close(); }} title={c.title}>
                  <span className="ellip grow">{c.title}</span>
                  {c.needsYou ? <span className="dot" /> : c.running ? <span className="spin" /> : null}
                </div>
              )) : null}
            </div>
          );
        })}
        {open.length > shown.length || (all && open.length > 7) ? (
          <div className="more" onClick={() => setAll(!all)}>{all ? "Show fewer" : `${open.length - shown.length} more`}</div>
        ) : null}
        {item("All projects", "☰", r.page === "projects", () => go({ page: "projects" }))}
        {showLoose && loose.length ? <>
          <div className="side-title">Loose chats</div>
          {loose.sort((a, b) => b.updated - a.updated).slice(0, 5).map((c) => (
            <div key={c.id} className={`nav sub-chat ${ctx.deck.focus === c.id ? "on" : ""}`} onClick={() => { ctx.openChat(c.id); close(); }} title={c.title}>
              <span className="ellip grow">{c.title}</span>{c.needsYou ? <span className="dot" /> : c.running ? <span className="spin" /> : null}
            </div>
          ))}
        </> : null}
        {item("All chats", "▤", r.page === "chats", () => go({ page: "chats" }))}
        <div className="gap" />
        {item("Library", "▧", r.page === "library", () => go({ page: "library", tab: "skills" }))}
        {item("Settings", "⚙", r.page === "settings", () => go({ page: "settings" }))}
      </div>
      <div className="hub-card" onClick={() => go({ page: "settings", tab: "hub" })} title={ctx.app.config.hubDisplay}>
        <span className={`hub-dot ${ctx.app.hubOK ? "ok" : "bad"}`} />
        <span className="ellip">{ctx.app.hubOK ? "Hub online" : "Can't reach hub"} · {(() => { try { return new URL(ctx.app.config.hubDisplay).hostname; } catch { return ctx.app.config.hubDisplay; } })()}</span>
      </div>
      {menu ? (
        <div className="menu floating" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 260) }} onMouseDown={(e) => e.stopPropagation()}>
          {([
            ["Continue", () => resume(ctx, menu.project)],
            ["Fresh chat", () => ctx.newChat(menu.project)],
            ["Open project", () => ctx.go({ page: "project", id: String(menu.project.id) })],
            null,
            ["Move to top", () => order.move(menu.project.id, "top")],
            ["Move up", () => order.move(menu.project.id, "up")],
            ["Move down", () => order.move(menu.project.id, "down")],
            ["Move to bottom", () => order.move(menu.project.id, "bottom")],
            null,
            ["Sort by recent", () => order.reset()],
          ] as ([string, () => void] | null)[]).map((it, i) => it === null ? <div key={i} className="menu-sep" /> : (
            <div key={i} className="menu-item" onClick={() => { setMenu(null); close(); it[1](); }}>{it[0]}</div>
          ))}
        </div>
      ) : null}
    </aside>
  );
}

// ---------------------------------------------------------------- toolbar
function Toolbar({ ctx, toggleSide }: { ctx: Ctx; toggleSide: () => void }) {
  const [q, setQ] = useState("");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = () => box.current?.focus();
    window.addEventListener("wl-search", focus);
    return () => window.removeEventListener("wl-search", focus);
  }, []);
  const title = (() => {
    const r = ctx.route;
    if (r.page === "project") return ctx.projects.find((p) => String(p.id) === r.id)?.name ?? "Project";
    if (r.page === "home" || r.page === "chat") {
      const c = ctx.app.chats.find((x) => x.id === ctx.deck.focus);
      return c ? oneLine(c.title, 50) : "New chat";
    }
    return { projects: "Projects", chats: "All chats", search: "Search", library: "Library", settings: "Settings" }[r.page as string] ?? "";
  })();
  return (
    <div className="toolbar">
      <button className="tool menu-btn" title="Menu" onClick={toggleSide}>☰</button>
      <button className="tool" title="Back" onClick={() => history.back()}>‹</button>
      <button className="tool" title="Forward" onClick={() => history.forward()}>›</button>
      <span className="tool-title ellip">{title}</span>
      <span className="grow" />
      <input ref={box} className="field tool-search" placeholder="Search everything" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && q.trim()) { ctx.go({ page: "search", q: q.trim() }); setQ(""); box.current?.blur(); } }} />
    </div>
  );
}

// -------------------------------------------------------------------- app
function App() {
  const data = useApp();
  const deck = useDeck();
  const [route, setRoute] = useState<Route>(() => routeFromURL());
  const [side, setSide] = useState(false);
  // The hub hands out links to saved sessions as /?chat=<id>.
  const [savedChat, setSavedChat] = useState(() => new URLSearchParams(location.search).get("chat"));
  const go = (next: Route, replace = false) => {
    const url = urlFor(next);
    if (replace) history.replaceState(null, "", url);
    else if (url !== location.pathname + location.search) history.pushState(null, "", url);
    setRoute(next);
  };
  const newChat = (project?: any, newProject?: boolean) => {
    const draft = deck.drafts.includes("launch") ? "launch" : deck.drafts[0] ?? deck.addDraft();
    deck.setFocus(draft);
    go({ page: "home", project, newProject });
  };
  const openChat = (id: string) => {
    deck.openChat(id);
    go({ page: "chat", id });
  };
  useEffect(() => {
    applyTheme();
    const media = matchMedia("(prefers-color-scheme: dark)");
    const follow = () => applyTheme();
    media.addEventListener("change", follow);
    const onPop = () => setRoute(routeFromURL());
    window.addEventListener("popstate", onPop);
    return () => { media.removeEventListener("change", follow); window.removeEventListener("popstate", onPop); };
  }, []);
  // A chat opened by its address (a link, back or forward) joins the deck.
  useEffect(() => {
    if (route.page === "chat" && route.id) {
      if (!deck.open.includes(route.id)) deck.openChat(route.id);
      else if (deck.focus !== route.id) deck.setFocus(route.id);
    }
  }, [route.page, route.id]);
  useEffect(() => {
    // For checking screens without a person: "page" or "page:id-or-tab".
    window.__nav = (r: string) => {
      const [page, id] = r.split(":");
      const tabbed = page === "settings" || page === "library" || page === "projects";
      go({ page: page as any, id: tabbed ? undefined : id, tab: tabbed ? id : undefined });
    };
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (e.key === "n" && !isWeb) { e.preventDefault(); newChat(); }
      if (e.key === "k") { e.preventDefault(); window.dispatchEvent(new Event("wl-search")); }
      if (e.key === ",") { e.preventDefault(); go({ page: "settings" }); }
      if (e.key === "[") { e.preventDefault(); history.back(); }
      if (e.key === "]") { e.preventDefault(); history.forward(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!data.app) return <div className="boot">Wolf Leader</div>;
  const ctx = { ...data, app: data.app, go, route, deck, newChat, openChat } as Ctx;
  let page: ReactNode;
  if (route.page === "project" && route.id) page = <ProjectPage ctx={ctx} id={Number(route.id)} key={route.id} />;
  else if (route.page === "projects") page = <Projects ctx={ctx} />;
  else if (route.page === "chats") page = <AllChats ctx={ctx} />;
  else if (route.page === "search") page = <Search ctx={ctx} />;
  else if (route.page === "settings") page = <Settings ctx={ctx} />;
  else if (route.page === "library") page = <Library ctx={ctx} />;
  else page = <ChatDeck ctx={ctx} />;
  return (
    <div className={`app ${side ? "side-open" : ""}`}>
      <Sidebar ctx={ctx} close={() => setSide(false)} />
      <div className="scrim" onClick={() => setSide(false)} />
      <main className={`main ${ctx.app.platform}`}>
        <Toolbar ctx={ctx} toggleSide={() => setSide(!side)} />
        <Guard key={urlFor(route)}>{page}</Guard>
      </main>
      {savedChat ? <SessionReader ctx={ctx} entry={{ chat_id: savedChat, title: "Saved session" }} close={() => { setSavedChat(null); history.replaceState(null, "", urlFor(route)); }} /> : null}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

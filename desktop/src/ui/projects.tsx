// Projects, as on the Mac: Focus (what deserves attention now), Board (the kanban columns, with
// drag and drop), and All (every project, filtered by stage and topic). Plus the sheets for a new
// project, loose sessions and build prompts.
import { useEffect, useState } from "react";
import { call, copy, errorText, hub, Markdown, Menu, oneLine, Sheet, when, whenISO } from "./kit";
import { lastUsed, pulse, refOf, resume, type Ctx } from "./state";

export function kanbanStatus(status: string, columns: any[]): string {
  if (columns.some((c) => c.status === status)) return status;
  const find = (s: string) => columns.find((c) => c.status === s)?.status ?? columns[0]?.status ?? status;
  if (status === "done" || status === "archived") return find("done");
  if (status === "backlog") return find("backlog");
  return find("in_progress");
}
const openGoals = (pr: any) => (pr?.goals ?? []).filter((g: any) => g.status !== "verified");
function isNow(ctx: Ctx, p: any): boolean {
  const pr = ctx.progress[p.id];
  if (openGoals(pr).some((g: any) => g.phase === "now")) return true;
  if (kanbanStatus(p.status, ctx.columns) !== "in_progress") return false;
  return lastUsed(ctx, p) > Date.now() / 1000 - 14 * 86_400;
}
function isNext(ctx: Ctx, p: any): boolean {
  const s = kanbanStatus(p.status, ctx.columns);
  if (isNow(ctx, p) || s === "done") return false;
  return openGoals(ctx.progress[p.id]).length > 0 || s === "in_progress";
}
const counts = (pr: any) => {
  const goals: any[] = pr?.goals ?? [];
  const verified = goals.filter((g) => g.status === "verified").length;
  return { verified, todo: goals.length - verified, problems: (pr?.open_problems ?? []).length };
};
function Counts({ pr }: { pr: any }) {
  const c = counts(pr);
  if (!c.verified && !c.todo && !c.problems) return null;
  return <span className="faint">{[c.verified ? `${c.verified} verified` : "", c.todo ? `${c.todo} to do` : "", c.problems ? `${c.problems} problem${c.problems === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")}</span>;
}

export function Projects({ ctx }: { ctx: Ctx }) {
  const tab = ctx.route.tab && ["focus", "board", "all"].includes(ctx.route.tab) ? ctx.route.tab : localStorage.getItem("wl.projects.tab") ?? "focus";
  const setTab = (t: string) => { localStorage.setItem("wl.projects.tab", t); ctx.go({ page: "projects", tab: t }, true); };
  const [q, setQ] = useState("");
  const [making, setMaking] = useState(false);
  const [loose, setLoose] = useState(false);
  const [unfiled, setUnfiled] = useState<number>(0);
  const [addingColumn, setAddingColumn] = useState(false);
  useEffect(() => {
    hub.get("/api/progress").then((d) => setUnfiled(d?.unfiled_sessions ?? 0)).catch(() => {});
    // Loose sessions that clearly belong somewhere get filed once per visit, as the Mac app does at launch.
    if (!sessionStorage.getItem("wl.autoFiled")) {
      sessionStorage.setItem("wl.autoFiled", "1");
      hub.send("POST", "/api/sessions/auto-file").then(() => ctx.loadProjects()).catch(() => {});
    }
  }, []);
  const match = (p: any) => {
    const t = q.trim().toLowerCase();
    if (!t) return true;
    const pr = ctx.progress[p.id];
    return [p.name, p.description, p.owner, ...(p.tags ?? []), ...(pr?.goals ?? []).map((g: any) => g.title)].some((x) => String(x ?? "").toLowerCase().includes(t));
  };
  const tabs: [string, string][] = [["focus", "Focus"], ["board", "Board"], ["all", "All"]];
  return (
    <div className={`page ${tab === "board" ? "full" : ""}`}>
      <div className="row head">
        <div className="tabs">{tabs.map(([id, label]) => <span key={id} className={`tab ${tab === id ? "on" : ""}`} onClick={() => setTab(id)}>{label}</span>)}</div>
        <input className="field grow" placeholder="Search projects and goals" value={q} onChange={(e) => setQ(e.target.value)} />
        {tab === "board" ? <button className="btn" onClick={() => setAddingColumn(true)}>Add column</button> : null}
        <button className="btn" onClick={() => ctx.loadProjects()} title="Refresh">↻</button>
        <button className="btn primary" onClick={() => setMaking(true)}>New project</button>
      </div>
      {tab === "focus" ? <Focus ctx={ctx} match={match} unfiled={unfiled} openLoose={() => setLoose(true)} /> : null}
      {tab === "board" ? <Board ctx={ctx} match={match} addingColumn={addingColumn} setAddingColumn={setAddingColumn} /> : null}
      {tab === "all" ? <All ctx={ctx} match={match} /> : null}
      {making ? <NewProjectSheet ctx={ctx} close={() => setMaking(false)} /> : null}
      {loose ? <LooseSessions ctx={ctx} close={() => { setLoose(false); hub.get("/api/progress").then((d) => setUnfiled(d?.unfiled_sessions ?? 0)).catch(() => {}); }} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------ focus
function Focus({ ctx, match, unfiled, openLoose }: { ctx: Ctx; match: (p: any) => boolean; unfiled: number; openLoose: () => void }) {
  const [building, setBuilding] = useState<any>(null);
  const visible = ctx.projects.filter(match);
  const now = visible.filter((p) => isNow(ctx, p)).sort((a, b) => lastUsed(ctx, b) - lastUsed(ctx, a));
  const next = visible.filter((p) => isNext(ctx, p)).sort((a, b) => lastUsed(ctx, b) - lastUsed(ctx, a));
  const parked = visible.length - now.length - next.length;
  return (
    <>
      <div className="eyebrow pad-top">Now</div>
      {now.length > 5 ? <div className="pill-msg warn">{now.length} projects are in play at once. Fewer gets more done: park one?</div> : null}
      <div className="cards">
        {now.map((p) => {
          const pr = ctx.progress[p.id];
          const ms: any[] = (pr?.milestones ?? []).slice().sort((a: any, b: any) => (a.position ?? 0) - (b.position ?? 0));
          const at = ms.findIndex((m) => m.status !== "done");
          const s = pulse(ctx, p);
          return (
            <div className="card big click" key={p.id} onClick={() => ctx.go({ page: "project", id: String(p.id) })}>
              <div className="row"><b className="grow ellip">{p.name}</b>{s.state !== "idle" ? <span className="tag warn">{s.line}</span> : null}</div>
              {pr?.north_star ? <p className="sub clamp2">★ {pr.north_star}</p> : null}
              {ms.length ? <p className="sub">Milestone {at < 0 ? ms.length : at + 1} of {ms.length}{at >= 0 ? `: ${oneLine(ms[at].title, 60)}` : " · all done"}</p> : null}
              {pr?.next_step?.text ? <p><b>Next:</b> {oneLine(pr.next_step.text, 140)}</p> : <p className="sub">{oneLine(pr?.where_it_stands || p.description, 140)}</p>}
              <div className="row"><Counts pr={pr} /><span className="grow" />
                <button className="btn" onClick={(e) => { e.stopPropagation(); setBuilding(p); }}>Build…</button>
                <button className="btn primary" onClick={(e) => { e.stopPropagation(); resume(ctx, p); }}>Continue</button></div>
            </div>
          );
        })}
        {!now.length ? <p className="sub">Nothing marked for now. Give a goal the “Now” phase, or move a project to In progress.</p> : null}
      </div>
      <div className="eyebrow pad-top">Next</div>
      <section className="group">
        {next.map((p) => (
          <div className="row line click" key={p.id} onClick={() => ctx.go({ page: "project", id: String(p.id) })}>
            <div className="grow min0"><b className="ellip">{p.name}</b><div className="sub ellip">{pulse(ctx, p).line}</div></div>
            <Counts pr={ctx.progress[p.id]} />
            <span className="faint">{when(lastUsed(ctx, p) - 978307200)}</span>
            <button className="btn" onClick={(e) => { e.stopPropagation(); resume(ctx, p); }}>Continue</button>
          </div>
        ))}
        {!next.length ? <p className="sub">Nothing lined up.</p> : null}
      </section>
      <div className="row pad-top">
        <button className="btn" onClick={() => ctx.go({ page: "projects", tab: "all" }, true)}>{parked} parked or done</button>
        {unfiled ? <button className="btn" onClick={openLoose}>{unfiled} loose session{unfiled === 1 ? "" : "s"}</button> : null}
      </div>
      {building ? <BuildPromptSheet ctx={ctx} project={building} close={() => setBuilding(null)} /> : null}
    </>
  );
}

// ------------------------------------------------------------------ board
function Board({ ctx, match, addingColumn, setAddingColumn }: { ctx: Ctx; match: (p: any) => boolean; addingColumn: boolean; setAddingColumn: (b: boolean) => void }) {
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [editing, setEditing] = useState<any>(null);
  const [deleting, setDeleting] = useState<any>(null);
  const [error, setError] = useState("");
  const columns = ctx.columns;
  const run = async (work: () => Promise<any>) => {
    setError("");
    try { await work(); } catch (e) { setError(errorText(e)); }
    await ctx.loadProjects();
  };
  const move = (id: number, status: string) => run(() => hub.send("PUT", `/api/projects/${id}`, { status }));
  const reorder = (status: string, dir: -1 | 1) => {
    const order = columns.map((c) => c.status);
    const i = order.indexOf(status);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    run(() => hub.send("PUT", "/api/kanban/columns-order", { statuses: order }));
  };
  const projects = ctx.projects.filter(match);
  return (
    <>
      {error ? <div className="pill-msg bad">{error}</div> : null}
      <div className="board">
        {columns.map((col, ci) => {
          const cards = projects.filter((p) => kanbanStatus(p.status, columns) === col.status).sort((a, b) => lastUsed(ctx, b) - lastUsed(ctx, a));
          return (
            <div key={col.status} className={`board-col ${over === col.status ? "over" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setOver(col.status); }} onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); setOver(null); if (dragging != null) move(dragging, col.status); setDragging(null); }}>
              <div className="row">
                <b className="grow ellip">{col.label}</b><span className="faint">{cards.length}</span>
                <Menu className="icon" label="⋯" items={[
                  ["Rename…", () => setEditing({ ...col })],
                  ["Move left", () => reorder(col.status, -1), ci === 0],
                  ["Move right", () => reorder(col.status, 1), ci === columns.length - 1],
                  null,
                  ["Delete column…", () => setDeleting({ ...col, moveTo: columns.find((c) => c.status !== col.status)?.status ?? "" }), columns.length < 2],
                ]} />
              </div>
              {col.description ? <p className="sub">{col.description}</p> : null}
              <div className="board-cards">
                {cards.map((p) => {
                  const pr = ctx.progress[p.id];
                  const s = pulse(ctx, p);
                  return (
                    <div key={p.id} className={`card click ${dragging === p.id ? "dragging" : ""}`} draggable onDragStart={() => setDragging(p.id)} onDragEnd={() => setDragging(null)}
                      onClick={() => ctx.go({ page: "project", id: String(p.id) })}>
                      <div className="row"><b className="grow ellip">{p.name}</b>{s.state === "needsYou" ? <span className="dot" /> : s.state === "working" ? <span className="spin" /> : null}</div>
                      <div className="sub clamp2">{s.line}</div>
                      <div className="row">
                        <Counts pr={pr} /><span className="grow" />
                        <Menu label={p.owner || "Owner"} title="Whose project this is" items={[["No owner", () => run(() => hub.send("PUT", `/api/projects/${p.id}`, { owner: "" }))], ...ctx.owners.map((o) => [o, () => run(() => hub.send("PUT", `/api/projects/${p.id}`, { owner: o }))] as [string, () => void])]} />
                        <Menu label="Move" items={columns.filter((c) => c.status !== col.status).map((c) => [c.label, () => move(p.id, c.status)] as [string, () => void])} />
                      </div>
                    </div>
                  );
                })}
                {!cards.length ? <p className="sub drop-hint">Drop a project here.</p> : null}
              </div>
            </div>
          );
        })}
      </div>
      {addingColumn || editing ? <ColumnSheet column={editing} close={() => { setAddingColumn(false); setEditing(null); }} save={(label, description) => run(() => editing
        ? hub.send("PUT", `/api/kanban/columns/${encodeURIComponent(editing.status)}`, { label, description })
        : hub.send("POST", "/api/kanban/columns", { label, description }))} /> : null}
      {deleting ? (
        <Sheet close={() => setDeleting(null)} form>
          <h3>Delete the “{deleting.label}” column?</h3>
          <label>Move its projects to<select className="field" value={deleting.moveTo} onChange={(e) => setDeleting({ ...deleting, moveTo: e.target.value })}>
            {columns.filter((c) => c.status !== deleting.status).map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}</select></label>
          <div className="row end"><button className="btn" onClick={() => setDeleting(null)}>Cancel</button>
            <button className="btn danger" onClick={() => { const d = deleting; setDeleting(null); run(() => hub.send("DELETE", `/api/kanban/columns/${encodeURIComponent(d.status)}?move_to=${encodeURIComponent(d.moveTo)}`)); }}>Delete column</button></div>
        </Sheet>
      ) : null}
    </>
  );
}
function ColumnSheet({ column, close, save }: { column: any; close: () => void; save: (label: string, description: string) => void }) {
  const [label, setLabel] = useState(column?.label ?? "");
  const [description, setDescription] = useState(column?.description ?? "");
  return (
    <Sheet close={close} form>
      <h3>{column ? "Rename column" : "New column"}</h3>
      <label>Name<input className="field" autoFocus value={label} onChange={(e) => setLabel(e.target.value)} /></label>
      <label>What goes here<input className="field" value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <div className="row end"><button className="btn" onClick={close}>Cancel</button>
        <button className="btn primary" disabled={!label.trim()} onClick={() => { save(label.trim(), description.trim()); close(); }}>Save</button></div>
    </Sheet>
  );
}

// -------------------------------------------------------------------- all
function All({ ctx, match }: { ctx: Ctx; match: (p: any) => boolean }) {
  const [stage, setStage] = useState("open");
  const [topic, setTopic] = useState("");
  const topics = [...new Set(ctx.projects.flatMap((p) => p.tags ?? []))].sort();
  const totals = ctx.projects.reduce((t, p) => ({ memories: t.memories + (p.memory_count ?? 0), chats: t.chats + (p.chat_count ?? 0) }), { memories: 0, chats: 0 });
  const lastSave = Object.values(ctx.progress).map((p: any) => p.last_session).filter(Boolean).sort().pop();
  const shown = ctx.projects.filter(match).filter((p) => {
    const s = kanbanStatus(p.status, ctx.columns);
    if (stage === "open" && (s === "done" || p.status === "archived")) return false;
    if (stage !== "open" && stage !== "all" && s !== stage) return false;
    return !topic || (p.tags ?? []).includes(topic);
  }).sort((a, b) => lastUsed(ctx, b) - lastUsed(ctx, a));
  const label = (p: any) => ctx.columns.find((c) => c.status === kanbanStatus(p.status, ctx.columns))?.label ?? p.status;
  return (
    <>
      <div className="stats">
        <div className="stat"><b>{ctx.projects.length}</b><span>Projects</span></div>
        <div className="stat"><b>{totals.memories.toLocaleString()}</b><span>Memories</span></div>
        <div className="stat"><b>{totals.chats.toLocaleString()}</b><span>Chats</span></div>
        <div className="stat"><b>{lastSave ? whenISO(lastSave) : "—"}</b><span>Last save</span></div>
      </div>
      <div className="row pad-top">
        <div className="tabs small">
          {[["open", "Open"], ...ctx.columns.map((c) => [c.status, c.label]), ["all", "Everything"]].map(([id, l]) => <span key={id} className={`tab ${stage === id ? "on" : ""}`} onClick={() => setStage(id)}>{l}</span>)}
        </div>
        {topics.length ? <select className="pill" value={topic} onChange={(e) => setTopic(e.target.value)}><option value="">Every topic</option>{topics.map((t) => <option key={t} value={t}>{t}</option>)}</select> : null}
        <span className="grow" /><span className="faint">{shown.length} of {ctx.projects.length}</span>
      </div>
      <section className="group">
        {shown.map((p) => (
          <div className="row click line" key={p.id} onClick={() => ctx.go({ page: "project", id: String(p.id) })}>
            <span className="tag soft">{label(p)}</span>
            <div className="grow min0"><b className="ellip">{p.name}</b><div className="sub ellip">{pulse(ctx, p).line}</div></div>
            <Counts pr={ctx.progress[p.id]} />
            <Menu label={p.owner || "Owner"} items={[["No owner", async () => { await hub.send("PUT", `/api/projects/${p.id}`, { owner: "" }); ctx.loadProjects(); }],
              ...ctx.owners.map((o) => [o, async () => { await hub.send("PUT", `/api/projects/${p.id}`, { owner: o }); ctx.loadProjects(); }] as [string, () => void])]} />
            <span className="faint">{when(lastUsed(ctx, p) - 978307200)}</span>
            <button className="btn" onClick={(e) => { e.stopPropagation(); resume(ctx, p); }}>Continue</button>
          </div>
        ))}
        {!shown.length ? <p className="sub">Nothing here.</p> : null}
      </section>
    </>
  );
}

// ----------------------------------------------------------- new project
export function NewProjectSheet({ ctx, close }: { ctx: Ctx; close: () => void }) {
  const [f, setF] = useState({ name: "", description: "", north_star: "", owner: ctx.app.config.person ?? "", status: "in_progress", milestones: "", folder: "", tags: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setF({ ...f, [k]: v });
  const make = async () => {
    setBusy(true);
    setError("");
    try {
      const made = await hub.send("POST", "/api/projects/start", {
        ...f, name: f.name.trim(), milestones: f.milestones.split("\n").map((m) => m.trim()).filter(Boolean), tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean),
      });
      await ctx.loadProjects();
      close();
      const id = made?.id ?? made?.project_id ?? made?.project?.id;
      if (id) ctx.go({ page: "project", id: String(id) });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet close={close} form>
      <h3>New project</h3>
      <label>Name<input className="field" autoFocus value={f.name} onChange={(e) => set("name", e.target.value)} /></label>
      <label>What it is<textarea className="field area" rows={2} value={f.description} onChange={(e) => set("description", e.target.value)} /></label>
      <label>North Star (where it's heading)<textarea className="field area" rows={2} value={f.north_star} onChange={(e) => set("north_star", e.target.value)} /></label>
      <div className="row">
        <label className="grow">Owner<select className="field" value={f.owner} onChange={(e) => set("owner", e.target.value)}><option value="">No owner</option>{ctx.owners.map((o) => <option key={o}>{o}</option>)}</select></label>
        <label className="grow">Stage<select className="field" value={f.status} onChange={(e) => set("status", e.target.value)}>{ctx.columns.map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}</select></label>
      </div>
      <label>Milestones (one per line)<textarea className="field area" rows={3} value={f.milestones} onChange={(e) => set("milestones", e.target.value)} /></label>
      <label>Folder (optional)<input className="field" value={f.folder} onChange={(e) => set("folder", e.target.value)} placeholder="Where its files are, if anywhere yet" /></label>
      <label>Topics (comma separated)<input className="field" value={f.tags} onChange={(e) => set("tags", e.target.value)} /></label>
      {error ? <p className="sub bad">{error}</p> : null}
      <div className="row end"><button className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={!f.name.trim() || busy} onClick={make}>{busy ? "Making…" : "Make project"}</button></div>
    </Sheet>
  );
}

// -------------------------------------------------------- loose sessions
export function LooseSessions({ ctx, close }: { ctx: Ctx; close: () => void }) {
  const [sessions, setSessions] = useState<any[] | null>(null);
  const [reading, setReading] = useState<any>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const load = () => hub.get("/api/sessions/unfiled?limit=200").then((d) => setSessions(d?.sessions ?? [])).catch(() => setSessions([]));
  useEffect(() => { load(); }, []);
  const after = async () => { await load(); ctx.loadProjects(); };
  const projects = ctx.projects.slice().sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Sheet close={close} wide>
      <div className="row"><h3 className="grow">Loose sessions</h3>
        <button className="btn" onClick={async () => { await hub.send("POST", "/api/sessions/one-offs").catch(() => {}); after(); }}>Move all to One-offs</button>
        <button className="btn" onClick={() => setConfirmAll(true)}>Delete all</button>
        <button className="btn" onClick={close}>Close</button></div>
      <p className="sub">Chats saved without a project. File each where it belongs, or let them go.</p>
      {confirmAll ? <div className="row line"><p className="grow">Delete all {sessions?.length ?? 0} loose sessions? This can't be undone.</p>
        <button className="btn" onClick={() => setConfirmAll(false)}>Keep</button>
        <button className="btn danger" onClick={async () => { setConfirmAll(false); for (const s of sessions ?? []) await hub.send("DELETE", `/api/chats/${s.id}`).catch(() => {}); after(); }}>Delete all</button></div> : null}
      <div className="sheet-list">
        {sessions === null ? <p className="sub">Loading…</p> : sessions.map((s) => (
          <div className="row line" key={s.id}>
            <div className="grow min0 click" onClick={() => setReading({ chat_id: s.id, title: s.title, summary: s.summary })}>
              <b className="ellip">{s.title || "Untitled"}</b><div className="sub ellip">{[s.workspace_path, s.device_name, `${s.messages} messages`].filter(Boolean).join(" · ")}</div></div>
            <span className="faint">{whenISO(s.happened_at)}</span>
            <select className="pill" value="" onChange={async (e) => { if (!e.target.value) return; await hub.send("POST", `/api/sessions/${s.id}/file`, { project_id: Number(e.target.value) }).catch(() => {}); after(); }}>
              <option value="">File under…</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <span className="x on" title="Delete" onClick={async () => { await hub.send("DELETE", `/api/chats/${s.id}`).catch(() => {}); after(); }}>×</span>
          </div>
        ))}
        {sessions && !sessions.length ? <p className="sub">None. Everything is filed.</p> : null}
      </div>
      {reading ? <SessionReader entry={reading} close={() => setReading(null)} /> : null}
    </Sheet>
  );
}

export function SessionReader({ entry, close, ctx }: { entry: any; close: () => void; ctx?: Ctx }) {
  const [messages, setMessages] = useState<any[] | null>(null);
  const [title, setTitle] = useState(entry.title);
  useEffect(() => {
    hub.get(`/api/chats/${entry.chat_id}/messages`).then((d) => setMessages(Array.isArray(d) ? d : d?.messages ?? [])).catch(() => setMessages([]));
    if (entry.title === "Saved session") hub.get(`/api/chats/${entry.chat_id}`).then((c) => c?.title && setTitle(c.title)).catch(() => {});
  }, [entry.chat_id]);
  const ready = ctx?.app.agents.filter((a) => a.found) ?? [];
  return (
    <Sheet close={close} wide>
      <div className="row"><h3 className="grow ellip">{title}</h3>
        {ctx && ready.length ? <Menu className="btn" label="Continue with…" items={ready.map((a) => [a.name, async () => { close(); ctx.openChat(await call("chat.import", entry.chat_id, a.id)); }] as [string, () => void])} /> : null}
        <button className="btn" onClick={close}>Close</button></div>
      <div className="sheet-list">
        {messages === null ? <p className="sub">Loading…</p> : messages.length ? messages.map((m, i) => (
          <div key={m.id ?? i} className={`msg ${m.role === "user" ? "user" : ""}`}>{m.role === "user" ? m.content : <Markdown text={m.content} />}</div>
        )) : <p className="sub">{entry.summary || "Nothing was saved for this session."}</p>}
      </div>
    </Sheet>
  );
}

// --------------------------------------------------------- build prompts
export function BuildPromptSheet({ ctx, project, close }: { ctx: Ctx; project: any; close: () => void }) {
  const pr = ctx.progress[project.id];
  const goals = openGoals(pr);
  const [picked, setPicked] = useState<number[]>(goals.filter((g: any) => g.phase === "now").map((g: any) => g.id));
  const [note, setNote] = useState("");
  const [prompt, setPrompt] = useState<string | null>(null);
  const [error, setError] = useState("");
  const ready = ctx.app.agents.filter((a) => a.found);
  const make = async () => {
    setError("");
    try {
      const d = await hub.send("POST", `/api/projects/${project.id}/build-prompts`, { goal_ids: picked, note });
      setPrompt(d?.body ?? d?.prompt ?? d?.text ?? JSON.stringify(d));
    } catch (e) {
      setError(errorText(e));
    }
  };
  const start = async (agentID: string) => {
    if (!prompt) return;
    const id = await call("chat.start", { agentID, project: refOf(project) }, prompt, []);
    close();
    ctx.openChat(id);
  };
  return (
    <Sheet close={close} wide>
      <div className="row"><h3 className="grow">Start a build: {project.name}</h3><button className="btn" onClick={close}>Close</button></div>
      {prompt === null ? (
        <div className="form">
          <p className="sub">Pick the goals to build. Wolf Leader writes a scoped brief a coding agent can follow.</p>
          {goals.map((g: any) => (
            <label key={g.id} className="check big"><input type="checkbox" checked={picked.includes(g.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, g.id] : picked.filter((x) => x !== g.id))} />
              <span><b>{g.title}</b>{g.done_when ? <span className="sub"> · done when {g.done_when}</span> : null} <span className="tag soft">{g.phase}</span></span></label>
          ))}
          {!goals.length ? <p className="sub">This project has no open goals yet. Add some on its page under The path.</p> : null}
          <textarea className="field area" rows={3} placeholder="Anything else the builder should know (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          {error ? <p className="sub bad">{error}</p> : null}
          <div className="row end"><button className="btn primary" disabled={!picked.length} onClick={make}>Write the build prompt</button></div>
        </div>
      ) : (
        <>
          <div className="sheet-list"><pre className="prompt">{prompt}</pre></div>
          <div className="row end pad-top">
            <button className="btn" onClick={() => copy(prompt)}>Copy</button>
            {ready.map((a) => <button key={a.id} className="btn primary" onClick={() => start(a.id)}>Start building with {a.name}</button>)}
          </div>
        </>
      )}
    </Sheet>
  );
}

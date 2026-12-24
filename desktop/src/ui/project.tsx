// One project, laid out like the Mac's project page: where you left off, its chats, the North Star,
// connected projects, the path, suggestions and open problems, the logbook, the journal, the brief
// and where it lives.
import { useEffect, useState } from "react";
import { copy, enc, errorText, Group, hub, Markdown, Menu, oneLine, useMore, whenISO } from "./kit";
import { ChatRow } from "./chat";
import { MemoryAdd, NorthStarCard, PathCard, ProjectMenu } from "./project-edit";
import { BuildPromptSheet, SessionReader } from "./projects";
import { pulse, resume, type Ctx } from "./state";

const TYPE_ORDER = ["goal", "decision", "constraint", "active_work", "problem", "caveat", "note"];
const TYPE_LABEL: Record<string, string> = { goal: "Goals", decision: "Decisions", constraint: "Constraints", active_work: "In progress", problem: "Problems", caveat: "Caveats", note: "Notes" };
export const cleanTitle = (t: any, fallback?: any) => {
  const s = String(t ?? "").replace(/<timestamp>[^<]*(<\/timestamp>)?/g, " ").replace(/<\/?[\w-]+>/g, " ").replace(/\s+/g, " ").trim();
  if (s && !/^[.…\s]+$/.test(s)) return s;
  const f = String(fallback ?? "").replace(/^[-*\s]+/, "").split("\n")[0].trim();
  return f ? oneLine(f, 80) : "Untitled session";
};

export function ProjectPage({ ctx, id }: { ctx: Ctx; id: number }) {
  const project = ctx.projects.find((p) => p.id === id);
  const pr = ctx.progress[id];
  const [logbook, setLogbook] = useState<any[]>([]);
  const [archived, setArchived] = useState<any[]>([]);
  const [howls, setHowls] = useState<Record<number, any>>({});
  const [memories, setMemories] = useState<any[]>([]);
  const [star, setStar] = useState<any>(null);
  const [brief, setBrief] = useState<any>(null);
  const [prompts, setPrompts] = useState<any[]>([]);
  const [paths, setPaths] = useState<any[]>([]);
  const [related, setRelated] = useState<any[]>([]);
  const [reading, setReading] = useState<any>(null);
  const [building, setBuilding] = useState(false);
  const [showBrief, setShowBrief] = useState(false);
  const [journal, setJournal] = useState("");
  const [linking, setLinking] = useState("");
  const [note, setNote] = useState("");
  const [allLog, setAllLog] = useState(false);
  const [allTypes, setAllTypes] = useState<Record<string, boolean>>({});
  const say = (t: string) => { setNote(t); setTimeout(() => setNote(""), 4000); };

  const loadEdits = () => {
    hub.get(`/api/memories?project_id=${id}&limit=5000`).then((d) => setMemories(Array.isArray(d) ? d : d?.memories ?? [])).catch(() => {});
    hub.get(`/api/projects/${id}/north-star`).then(setStar).catch(() => {});
    hub.get(`/api/projects/${id}/paths`).then((d) => setPaths(Array.isArray(d) ? d : d?.paths ?? [])).catch(() => {});
    hub.get(`/api/projects/${id}/build-prompts`).then((d) => setPrompts(d?.prompts ?? [])).catch(() => {});
  };
  const loadLog = () => {
    hub.get(`/api/projects/${id}/where-left-off`).then((d) => setLogbook(d?.entries ?? [])).catch(() => {});
    hub.get(`/api/projects/${id}/chats?archived=true&limit=200`).then((d) => setArchived([...(d?.active ?? []), ...(d?.archived ?? [])])).catch(() => {});
    hub.get(`/api/howls?project_id=${id}&limit=100`).then((d) => {
      const by: Record<number, any> = {};
      for (const h of Array.isArray(d) ? d : d?.howls ?? []) if (h.chat_id && !by[h.chat_id]) by[h.chat_id] = h;
      setHowls(by);
    }).catch(() => {});
  };
  const reload = async () => { await ctx.loadProjects(); loadEdits(); };
  useEffect(() => {
    setLogbook([]); setArchived([]); setMemories([]); setStar(null); setBrief(null); setRelated([]); setPaths([]); setPrompts([]);
    loadLog();
    loadEdits();
    hub.get(`/api/projects/${id}/agent-brief`).then(setBrief).catch(() => {});
  }, [id]);
  useEffect(() => {
    if (!project?.slug) return;
    hub.get(`/api/eat?slug=${enc(project.slug)}`).then((d) => {
      const seen = new Set<number>();
      setRelated((d?.brief?.related ?? []).filter((r: any) => r.kind === "project" && r.id !== id && (r.similarity ?? 0) >= 0.6 && !seen.has(r.id) && seen.add(r.id) && ctx.projects.some((p) => p.id === r.id)));
    }).catch(() => {});
  }, [project?.slug]);

  if (!project) return <div className="page"><div className="muted pad">Loading the project…</div></div>;
  const state = pulse(ctx, project);
  const chats = ctx.app.chats.filter((c) => c.projectID === id).sort((a, b) => b.updated - a.updated);
  const latest = chats[0];
  const stands = String(pr?.where_it_stands ?? project.description ?? "").replace(/\*\*/g, "");

  // The logbook: summaries from where-left-off, plus every archived session the hub kept, newest first.
  const seen = new Set<number>();
  const entries: { chat_id: any; title: string; summary: any; at: any; device?: string; messages?: number }[] = [
    ...logbook.map((e) => ({ chat_id: e.chat_id, title: cleanTitle(e.title, e.agent_summary || e.summary), summary: e.agent_summary || e.summary, at: e.occurred_at || e.saved_at })),
    ...archived.map((c) => { const summary = (() => { try { return JSON.parse(c.metadata || "{}").human_summary; } catch { return ""; } })() || c.content; return { chat_id: c.id, title: cleanTitle(c.title, summary), summary, at: c.occurred_at || c.updated_at, device: c.device_name, messages: c.message_count }; }),
  ].filter((e) => e.chat_id && !seen.has(e.chat_id) && seen.add(e.chat_id)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const last = entries[0];

  const byType: Record<string, any[]> = {};
  for (const m of memories) (byType[TYPE_ORDER.includes(m.type) ? m.type : "note"] ||= []).push(m);

  const writeJournal = async () => {
    const text = journal.trim();
    if (!text) return;
    try {
      await hub.send("POST", `/api/projects/${id}/journal`, { text });
      setJournal("");
      say("Saved to the logbook.");
      loadLog();
      reload();
    } catch (e) {
      say(errorText(e));
    }
  };
  const link = async () => {
    const path = linking.trim();
    if (!path) return;
    try {
      await hub.send("POST", `/api/projects/${id}/paths`, { path, kind: "workspace" });
      setLinking("");
      loadEdits();
    } catch (e) {
      say(errorText(e));
    }
  };
  const refreshBrief = async () => {
    say("Refreshing the brief…");
    try {
      await hub.send("POST", `/api/projects/${id}/distill`, {});
      setBrief(await hub.get(`/api/projects/${id}/agent-brief`));
      say("Brief refreshed.");
    } catch (e) {
      say(errorText(e));
    }
  };

  return (
    <div className="page">
      <div className="crumb" onClick={() => ctx.go({ page: "projects" })}>‹ Projects</div>
      <div className="eyebrow">Project</div>
      <h1 className="h-project">{project.name}</h1>
      {project.description ? <p className="sub purpose">{project.description}</p> : null}
      <div className="meta">
        <ProjectMenu project={project} columns={ctx.columns} owners={ctx.owners} reload={reload} onDeleted={() => ctx.go({ page: "projects" })} onBuild={() => setBuilding(true)} />
        <button className="btn" onClick={() => setBuilding(true)}>Start a build…</button>
        <span className="faint">{project.chat_count ?? 0} sessions · {project.memory_count ?? 0} memories{pr?.last_session ? ` · last worked on ${whenISO(pr.last_session)}` : ""}</span>
        {note ? <span className="tag good">{note}</span> : null}
      </div>

      <section className="group hero-card">
        <div className="row">
          <span className="eyebrow accent">Where you left off</span>
          {state.state === "needsYou" ? <span className="tag warn">Needs your OK</span> : state.state === "working" ? <span className="tag warn">Working</span> : null}
          <span className="grow" />
          <span className="faint">{whenISO(pr?.last_session ?? project.updated_at)}</span>
        </div>
        <p className="stands">{stands || "Nothing saved yet. Start a chat and Wolf Leader keeps track from here."}</p>
        {last?.summary && last.summary !== stands ? <><div className="eyebrow">Last session</div><p className="sub clamp">{last.summary}</p></> : null}
        {pr?.next_step?.text ? <><div className="eyebrow accent">Next step</div><p><b>{pr.next_step.text}</b></p>{pr.next_step.done_when ? <p className="sub">Done when: {pr.next_step.done_when}</p> : null}</> : null}
        <div className="row">
          <button className="btn primary" onClick={() => resume(ctx, project)} title={latest ? `Opens “${latest.title}”` : "Starts this project's first chat"}>▶ {latest ? "Continue" : "Start"}</button>
          {latest ? <button className="btn" onClick={() => ctx.newChat(project)}>＋ Fresh chat</button> : null}
        </div>
      </section>

      {chats.length > 1 ? <ProjectChats ctx={ctx} chats={chats} /> : null}

      <NorthStarCard projectID={id} star={star} suggestion={project.description ?? ""} reload={reload} />

      {related.length ? (
        <Group title="Connected to" subtitle="Projects whose journals overlap with this one." icon="⋈" fold="project.connected">
          <div className="row wrap">{related.slice(0, 6).map((r) => <button key={r.id} className="btn" onClick={() => ctx.go({ page: "project", id: String(r.id) })}>{ctx.projects.find((p) => p.id === r.id)?.name ?? r.title}</button>)}</div>
        </Group>
      ) : null}

      <PathCard projectID={id} progress={pr} reload={reload} />

      {pr?.suggestions?.length ? (
        <Group title="From your notes" subtitle="Things the journal mentions that could become goals." icon="✎" fold="project.suggestions" startOpen>
          {pr.suggestions.map((s: any) => (
            <div className="row line" key={s.memory_id}>
              <p className="grow">{s.text}</p><span className="tag soft">{s.type}</span>
              <button className="btn" onClick={async () => { await hub.send("POST", `/api/projects/${id}/goals`, { title: s.text.slice(0, 200), source_memory_id: s.memory_id, phase: "next" }).catch((e) => say(errorText(e))); reload(); }}>Make this a goal</button>
            </div>
          ))}
        </Group>
      ) : null}

      {pr?.open_problems?.length ? (
        <Group title="Still unverified" subtitle="Open problems from the journal." icon="⚠" fold="project.unverified">
          {pr.open_problems.map((p: any) => <p className="memory" key={p.id}>• {p.text}</p>)}
        </Group>
      ) : null}

      <Group title="Logbook" subtitle="What each session did, newest first. Open one to read it." icon="▥" fold="project.logbook" startOpen>
        <div className="row">
          <input className="field grow" value={journal} onChange={(e) => setJournal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") writeJournal(); }} placeholder="Write an entry: what happened, what you decided, what's next" />
          <button className="btn" disabled={!journal.trim()} onClick={writeJournal}>Add entry</button>
        </div>
        {entries.length ? (allLog ? entries : entries.slice(0, 8)).map((e) => {
          const h = howls[e.chat_id];
          return (
            <div className="row click line" key={e.chat_id} onClick={() => setReading(e)}>
              <div className="grow min0">
                <b className="ellip">{e.title}</b>
                <div className="sub clamp2">{e.summary}</div>
                {h || e.device ? <div className="faint">{[h?.device_name || e.device, h?.git_commit ? `commit ${String(h.git_commit).slice(0, 7)}${h.git_branch ? ` on ${h.git_branch}` : ""}` : "", e.messages ? `${e.messages} messages` : ""].filter(Boolean).join(" · ")}</div> : null}
              </div>
              <span className="faint">{whenISO(e.at)}</span>
            </div>
          );
        }) : <p className="sub">No sessions saved yet.</p>}
        {entries.length > 8 ? <span className="link" onClick={() => setAllLog(!allLog)}>{allLog ? "Show fewer" : `Show all ${entries.length}`}</span> : null}
      </Group>

      <Group title="What the journal knows" subtitle={`${memories.length} memories`} icon="◈" fold="project.memories">
        {TYPE_ORDER.filter((t) => byType[t]?.length).map((type) => (
          <div key={type}>
            <div className="eyebrow">{TYPE_LABEL[type]} · {byType[type].length}</div>
            {(allTypes[type] ? byType[type] : byType[type].slice(0, 5)).map((m) => (
              <div className="row memory-row" key={m.id}><p className="memory grow">• {m.content}</p><span className="x" title="Forget this" onClick={async () => { await hub.send("DELETE", `/api/memories/${m.id}`).catch(() => {}); loadEdits(); }}>×</span></div>
            ))}
            {byType[type].length > 5 ? <span className="link" onClick={() => setAllTypes({ ...allTypes, [type]: !allTypes[type] })}>{allTypes[type] ? "Show fewer" : `Show all ${byType[type].length}`}</span> : null}
          </div>
        ))}
        <MemoryAdd projectID={id} reload={reload} />
        {!memories.length ? <p className="sub">Nothing yet.</p> : null}
      </Group>

      <Group title="Project brief" subtitle="What every AI is told at the start of a chat here." icon="▤" fold="project.brief">
        <div className="row">
          <button className="btn" onClick={() => setShowBrief(!showBrief)}>{showBrief ? "Hide the brief" : "Show the brief"}</button>
          <button className="btn" onClick={() => { copy(brief?.brief_md || brief?.project_md || ""); say("Brief copied."); }}>Copy</button>
          <button className="btn" onClick={refreshBrief}>Refresh</button>
          {brief?.agent_prompt ? <button className="btn" onClick={() => { copy(brief.agent_prompt); say("Start prompt copied."); }}>Copy the start prompt</button> : null}
        </div>
        {showBrief ? (brief?.brief_md || brief?.project_md ? <Markdown text={brief.brief_md || brief.project_md} /> : <p className="sub">{brief?.purpose_summary || "No brief yet."}</p>) : null}
        {prompts.length ? <>
          <div className="eyebrow">Build prompts handed out</div>
          {prompts.map((p) => (
            <div className="row line" key={p.id}>
              <div className="grow min0"><b className="ellip">{p.title}</b><div className="faint">{whenISO(p.created_at)}</div></div>
              <button className="btn" onClick={() => { copy(p.body); say("Build prompt copied."); }}>Copy</button>
            </div>
          ))}
        </> : null}
      </Group>

      <Group title="Where it lives" subtitle="Folders, topics and the short name agents use." icon="⌂" fold="project.lives">
        <div className="row wrap">
          <span className="faint">Short name</span><code>{project.slug}</code>
          {(project.tags ?? []).map((t: string) => <span key={t} className="tag soft">{t}</span>)}
        </div>
        {paths.map((p) => (
          <div className="row line" key={p.id ?? p.path}>
            <code className="grow ellip">{p.path}</code>
            <span className="faint">{[p.kind, p.device_name].filter(Boolean).join(" · ")}</span>
            <span className="x on" title="Unlink this folder" onClick={async () => { await hub.send("DELETE", `/api/projects/${id}/paths?path=${enc(p.path)}`).catch(() => {}); loadEdits(); }}>×</span>
          </div>
        ))}
        <div className="row">
          <input className="field grow" value={linking} onChange={(e) => setLinking(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") link(); }} placeholder="Link a folder: /path/to/the/project" />
          <button className="btn" disabled={!linking.trim()} onClick={link}>Link</button>
        </div>
      </Group>

      {reading ? <SessionReader ctx={ctx} entry={reading} close={() => setReading(null)} /> : null}
      {building ? <BuildPromptSheet ctx={ctx} project={project} close={() => setBuilding(false)} /> : null}
    </div>
  );
}

function ProjectChats({ ctx, chats }: { ctx: Ctx; chats: any[] }) {
  const more = useMore(chats.length, 6, 20);
  return (
    <Group title="Conversations" subtitle={`${chats.length} in this project, newest first.`} icon="▤" fold="project.chats" startOpen>
      {chats.slice(0, more.shown).map((c) => (
        <div className="row" key={c.id}>
          <div className="grow min0"><ChatRow ctx={ctx} chat={c} /></div>
          <Menu className="icon" label="⋯" items={[["Open", () => ctx.openChat(c.id)], ["Remove from Chats", async () => { await window.wolf.call("chat.remove", c.id); ctx.reload(); }]]} />
        </div>
      ))}
      {more.more}
    </Group>
  );
}

// Search, as the Mac's Ask view: one question, answered with a summary, the projects it touches,
// what the journal knows, the sessions where it came up, and the raw matches grouped by kind.
import { useEffect, useState } from "react";
import { enc, errorText, Group, hub, oneLine, useMore, whenISO } from "./kit";
import { SessionReader } from "./projects";
import { cleanTitle } from "./project";
import type { Ctx } from "./state";

const KINDS: [string, string, (r: any) => boolean][] = [
  ["convo", "Conversations", (r) => r.kind === "convo" || r.kind === "message" || r.kind === "chat"],
  ["memory", "Memories", (r) => r.kind === "memory"],
  ["file", "Files", (r) => r.kind === "file" || r.kind === "doc" || r.kind === "document"],
];

export function Search({ ctx }: { ctx: Ctx }) {
  const [q, setQ] = useState(ctx.route.q ?? localStorage.getItem("wl.search.q") ?? "");
  const [answer, setAnswer] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reading, setReading] = useState<any>(null);
  const run = async (text = q) => {
    const t = text.trim();
    if (!t) return;
    localStorage.setItem("wl.search.q", t);
    if (ctx.route.q !== t) ctx.go({ page: "search", q: t }, true);
    setBusy(true);
    setError("");
    try {
      setAnswer(await hub.get(`/api/ask?q=${enc(t)}`));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (ctx.route.q) { setQ(ctx.route.q); run(ctx.route.q); }
    else if (q) run(q);
  }, [ctx.route.q]);

  const results: any[] = answer?.results ?? [];
  const projectIDs = [...new Set([answer?.understood?.project?.id, ...results.map((r) => r.project_id), ...(answer?.sessions ?? []).map((s: any) => s.project_id)].filter(Boolean))].slice(0, 6) as number[];
  const projectName = (id: number) => ctx.projects.find((p) => p.id === id)?.name;
  return (
    <div className="page">
      <div className="eyebrow">Search</div>
      <h1>Find anything</h1>
      <div className="row">
        <input className="field grow" autoFocus placeholder="Ask about any project, decision or past chat, from every AI and device" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} />
        <button className="btn primary" onClick={() => run()}>{busy ? "Searching…" : "Search"}</button>
      </div>
      {error ? <p className="sub bad">{error}</p> : null}
      {answer ? (
        <>
          {answer.summary ? <section className="group hero-card"><div className="eyebrow accent">Answer</div><p className="stands">{answer.summary}</p></section> : null}
          {projectIDs.filter(projectName).length ? (
            <Group title="Projects" icon="◧">
              <div className="row wrap">{projectIDs.filter(projectName).map((id) => <button key={id} className="btn" onClick={() => ctx.go({ page: "project", id: String(id) })}>{projectName(id)}</button>)}</div>
            </Group>
          ) : null}
          {(answer.sections ?? []).filter((s: any) => s.items?.length).map((s: any) => (
            <Section key={s.kind + s.title} title={s.title} items={s.items} render={(it) => (
              <div className={`row line ${it.chat_id || it.project_id ? "click" : ""}`} key={it.memory_id ?? it.text} onClick={() => it.chat_id ? setReading({ chat_id: it.chat_id, title: it.project || "Session", summary: it.text }) : it.project_id && ctx.go({ page: "project", id: String(it.project_id) })}>
                <p className="grow">{it.text}</p><span className="faint">{[it.project, it.when].filter(Boolean).join(" · ")}</span>
              </div>
            )} />
          ))}
          {answer.sessions?.length ? <Section title="Sessions" items={answer.sessions} render={(s) => (
            <div className="row line click" key={s.chat_id} onClick={() => setReading({ chat_id: s.chat_id, title: cleanTitle(s.title), summary: s.summary })}>
              <div className="grow min0"><b className="ellip">{cleanTitle(s.title)}</b><div className="sub clamp2">{s.summary}</div></div>
              <span className="faint">{[s.project, s.when].filter(Boolean).join(" · ")}</span>
            </div>
          )} /> : null}
          {KINDS.map(([kind, title, test]) => {
            const items = results.filter(test);
            return items.length ? <Section key={kind} title={title} items={items} render={(r) => (
              <div className={`row line ${r.chat_id || r.project_id ? "click" : ""}`} key={`${r.kind}-${r.id}`} onClick={() => r.chat_id ? setReading({ chat_id: r.chat_id, title: cleanTitle(r.chat_title || r.title), summary: r.content }) : r.project_id && ctx.go({ page: "project", id: String(r.project_id) })}>
                {r.memory_type ? <span className="tag soft">{r.memory_type}</span> : null}
                <div className="grow min0"><b className="ellip">{oneLine(cleanTitle(r.title).replace(/^\[\w+\]\s*/, ""), 120)}</b>{r.content && r.content !== r.title ? <div className="sub clamp2">{oneLine(r.content, 260)}</div> : null}</div>
                <span className="faint">{[projectName(r.project_id), r.when || whenISO(r.when_iso)].filter(Boolean).join(" · ")}</span>
              </div>
            )} /> : null;
          })}
          {!results.length && !answer.sessions?.length && !(answer.sections ?? []).some((s: any) => s.items?.length) ? <p className="sub pad-top">Nothing found. Try different words.</p> : null}
        </>
      ) : null}
      {reading ? <SessionReader ctx={ctx} entry={reading} close={() => setReading(null)} /> : null}
    </div>
  );
}

function Section({ title, items, render }: { title: string; items: any[]; render: (item: any) => any }) {
  const more = useMore(items.length, 3, 10);
  return (
    <Group title={title} subtitle={`${items.length}`}>
      {items.slice(0, more.shown).map(render)}
      {more.more}
    </Group>
  );
}

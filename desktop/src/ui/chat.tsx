// Chats, as on the Mac: open chats sit side by side in a deck, grouped by project like browser tab
// groups, with empty new-chat columns at the end. Each column is a full chat.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { call, copy, errorText, fileURL, hub, isImagePath, isOpen, isWeb, Markdown, Menu, oneLine, Sheet, upload, useLocal, when } from "./kit";
import { canDictate, isSharing, MicButton, ReadAloudButton, ScreenButton, sharedFrame, speak, useReadAloud } from "./media";
import { draftKey, lastUsed, openProjects, pulse, refOf, resume, type Ctx } from "./state";

// ----------------------------------------------------------- model menu
const CLAUDE_MODELS: [string, string][] = [["", "Default model"], ["fable", "Fable"], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const effortLabel = (e: string) => (e === "xhigh" ? "Extra high" : e[0].toUpperCase() + e.slice(1));
let codexModels: Promise<any[]> | null = null;
function useCodexModels(on: boolean) {
  const [models, setModels] = useState<any[]>([]);
  useEffect(() => {
    if (!on) return;
    codexModels ??= call("agents.models", "codex").then((m) => m ?? []).catch(() => []);
    codexModels.then((m) => { setModels(m); if (!m.length) codexModels = null; });
  }, [on]);
  return models;
}
export function ModelMenu({ agentID, model, effort, onChange, disabled }: { agentID: string; model?: string; effort?: string; onChange: (m?: string, e?: string) => void; disabled?: boolean }) {
  const codex = useCodexModels(agentID === "codex");
  if (agentID !== "claude" && agentID !== "codex") return null;
  const models: [string, string][] = agentID === "claude" ? CLAUDE_MODELS : [["", "Default model"], ...codex.map((m) => [m.id, m.label] as [string, string])];
  const efforts: string[] = agentID === "codex" ? (codex.find((m) => m.id === model)?.efforts?.length ? codex.find((m) => m.id === model).efforts : EFFORTS) : EFFORTS;
  const pickModel = (m: string) => {
    const next = agentID === "codex" ? codex.find((x) => x.id === m) : null;
    // Keep the effort when the new model offers it.
    const keep = effort && (!next?.efforts?.length || next.efforts.includes(effort)) ? effort : undefined;
    onChange(m || undefined, keep);
  };
  return (
    <>
      <select className="pill" value={model ?? ""} disabled={disabled} onChange={(e) => pickModel(e.target.value)} title="Which model">
        {models.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        {model && !models.some(([id]) => id === model) ? <option value={model}>{model}</option> : null}
      </select>
      <select className="pill" value={effort ?? ""} disabled={disabled} onChange={(e) => onChange(model, e.target.value || undefined)} title="How hard it thinks">
        <option value="">Default effort</option>
        {efforts.map((e) => <option key={e} value={e}>{effortLabel(e)} effort</option>)}
      </select>
    </>
  );
}

// ------------------------------------------------------------- composer
function Tray({ files, setFiles }: { files: string[]; setFiles: (f: string[]) => void }) {
  if (!files.length) return null;
  return (
    <div className="tray">
      {files.map((f) => (
        <span className={`thumb ${isImagePath(f) ? "img" : ""}`} key={f} title={f}>
          {isImagePath(f) ? <img src={fileURL(f)} alt="" /> : <span className="ellip">📎 {f.split(/[\\/]/).pop()}</span>}
          <b onClick={() => setFiles(files.filter((x) => x !== f))}>×</b>
        </span>
      ))}
    </div>
  );
}

function SnippetMenu({ projectID, onInsert, disabled }: { projectID?: number | null; onInsert: (t: string) => void; disabled?: boolean }) {
  const [snippets, setSnippets] = useState<any[] | null>(null);
  const load = () => hub.get("/api/snippets?limit=500").then((d) => setSnippets(d?.snippets ?? [])).catch(() => setSnippets([]));
  const sorted = (snippets ?? []).slice().sort((a, b) => Number(b.project_id === projectID) - Number(a.project_id === projectID));
  return (
    <span onMouseEnter={() => snippets === null && load()}>
      <Menu className="icon" label="❏" title="Insert a saved snippet" items={snippets === null ? [["Loading…", () => {}, true]]
        : sorted.length ? sorted.slice(0, 40).map((s) => [<span key={s.id}>{s.title || oneLine(s.content, 40)}{s.project_id && s.project_id === projectID ? <span className="faint"> · this project</span> : null}</span>, () => onInsert(s.content)])
        : [["No snippets yet. Add them in Library › Snippets.", () => {}, true]]} />
    </span>
  );
}

export function Composer(p: {
  id: string; value: string; setValue: (v: string) => void; files: string[]; setFiles: (f: string[]) => void;
  onSend: () => void; onStop?: () => void; busy?: boolean; locked?: boolean; placeholder: string; big?: boolean;
  projectID?: number | null; left?: ReactNode; right?: ReactNode; autoFocus?: boolean; maxHeight?: number;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [drag, setDrag] = useState(false);
  const [note, setNote] = useState("");
  const grow = () => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, p.maxHeight ?? 320) + "px";
  };
  useEffect(grow, [p.value]);
  useEffect(() => { if (p.autoFocus) box.current?.focus(); }, []);
  const add = async (files: File[]) => {
    if (!files.length) return;
    setNote("Adding…");
    try {
      const paths = await upload(files);
      p.setFiles([...p.files, ...paths.filter((x) => !p.files.includes(x))]);
      setNote("");
    } catch (e) {
      setNote(errorText(e));
    }
  };
  const pick = async () => {
    const picked: string[] = await call("files.pick").catch((e) => { setNote(errorText(e)); return []; });
    p.setFiles([...p.files, ...picked.filter((x) => !p.files.includes(x))]);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); p.onSend(); return; }
    if (e.key === "." && (e.metaKey || e.ctrlKey) && p.busy) { e.preventDefault(); p.onStop?.(); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) { e.preventDefault(); p.onSend(); }
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      add(files);
      return;
    }
    // Very large pastes would freeze the box; keep the first 20,000 characters.
    const text = e.clipboardData.getData("text");
    if (text.length > 20_000) {
      e.preventDefault();
      p.setValue(p.value + text.slice(0, 20_000));
      setNote("That paste was long, so only the first 20,000 characters were kept. Attach it as a file instead.");
    }
  };
  const disabled = p.locked;
  return (
    <div className={`composer ${p.big ? "big" : ""} ${drag ? "drag" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); add([...e.dataTransfer.files]); }}>
      <Tray files={p.files} setFiles={p.setFiles} />
      <textarea ref={box} rows={p.big ? 3 : 1} placeholder={p.placeholder} value={p.value} disabled={disabled}
        onChange={(e) => p.setValue(e.target.value)} onKeyDown={onKey} onPaste={onPaste} />
      {note ? <div className="sub">{note}</div> : null}
      <div className="bar">
        {p.left}
        <SnippetMenu projectID={p.projectID} disabled={disabled} onInsert={(t) => p.setValue(p.value ? p.value + (p.value.endsWith("\n") ? "" : "\n") + t : t)} />
        <button className="icon" title={isWeb ? "Attach files or images (or paste or drop them here)" : "Attach files or images"} disabled={disabled} onClick={pick}>📎</button>
        <ScreenButton disabled={disabled} onFiles={(paths) => p.setFiles([...p.files, ...paths])} />
        {canDictate ? <MicButton id={p.id} disabled={disabled} onText={(t) => p.setValue(p.value ? `${p.value.replace(/\s+$/, "")} ${t}` : t)} /> : null}
        <ReadAloudButton />
        <span className="grow" />
        {p.right}
        {p.busy && p.onStop ? <button className="btn" onClick={p.onStop} title="Stop (⌘.)">■ Stop</button>
          : <button className={p.big ? "send" : "btn primary"} disabled={disabled || (!p.value.trim() && !p.files.length)} onClick={p.onSend} title="Send (Return)">{p.big ? "↑" : "Send"}</button>}
      </div>
    </div>
  );
}

/** Attachments to send, plus a fresh picture of the screen while it's being shared. */
async function withScreen(files: string[]): Promise<string[]> {
  return isSharing() ? [...files, ...(await sharedFrame().catch(() => []))] : files;
}

// --------------------------------------------------------- project picker
export function ProjectPicker({ ctx, close, pick, current }: { ctx: Ctx; close: () => void; pick: (p: any) => void; current?: number | null }) {
  const [q, setQ] = useState("");
  const list = ctx.projects.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || lastUsed(ctx, b) - lastUsed(ctx, a));
  return (
    <Sheet close={close}>
      <h3>Choose a project</h3>
      <input className="field" autoFocus placeholder="Find a project" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && list[0]) { pick(list[0]); close(); } }} />
      <div className="sheet-list pad-top">
        {list.map((p) => (
          <div key={p.id} className={`nav ${p.id === current ? "on" : ""}`} onClick={() => { pick(p); close(); }}>
            <span className="grow ellip">{p.name}</span><span className="faint">{p.status?.replace(/_/g, " ")}</span>
          </div>
        ))}
        {!list.length ? <p className="sub">No project by that name.</p> : null}
      </div>
    </Sheet>
  );
}

// ----------------------------------------------------------- a chat
function StepGroup({ items }: { items: any[] }) {
  const [open, setOpen] = useState(false);
  const running = items.some((i) => i.status === "running");
  const failed = items.filter((i) => i.status === "failed").length;
  return (
    <div className="steps">
      <div className="steps-head" onClick={() => setOpen(!open)}>
        <span className="caret">{open ? "▾" : "▸"}</span>
        {running ? <span className="spin" /> : null}
        {running ? oneLine(items[items.length - 1].text, 90) : `${items.length} step${items.length === 1 ? "" : "s"}${failed ? ` · ${failed} failed` : ""}`}
      </div>
      {open ? items.map((i) => <Step key={i.id + i.kind} item={i} />) : null}
    </div>
  );
}
function Step({ item }: { item: any }) {
  const [open, setOpen] = useState(false);
  const mark = item.kind === "thinking" ? "…" : item.status === "failed" ? "✕" : item.status === "running" ? "⋯" : "✓";
  const body = item.kind === "thinking" ? item.text : [item.detail, item.output].filter(Boolean).join("\n\n");
  return (
    <div className="step">
      <div className={`step-head ${item.status === "failed" ? "bad" : ""}`} onClick={() => setOpen(!open)}>{mark} {item.kind === "thinking" ? "Thinking" : item.text}</div>
      {open && body ? <pre>{body}</pre> : null}
    </div>
  );
}

const SIGN_IN = /not logged in|please (log|sign) ?in|run .*login|authenticat|unauthori[sz]ed|\b401\b|invalid api key|api key|credentials|oauth/i;

function SaveBadge({ save }: { save: any }) {
  if (!save || save.state === "idle") return null;
  if (save.state === "saving") return <span className="tag soft" title="Filing this chat in its project's logbook">Saving…</span>;
  if (save.state === "failed") return <span className="tag bad" title={save.error}>Not saved</span>;
  return <span className="tag good" title="Filed in the project's logbook">Saved {new Date(save.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>;
}

export function ChatColumn({ ctx, id, focused, onClose, onFocus }: { ctx: Ctx; id: string; focused: boolean; onClose: () => void; onFocus: () => void }) {
  const [snap, setSnap] = useState<{ record: any; busy: boolean; awaiting?: boolean; saveState?: any } | null | undefined>(undefined);
  const [draft, setDraftRaw] = useState(() => localStorage.getItem(`wl.draft.${id}`) ?? "");
  const [files, setFiles] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [readAloud] = useReadAloud();
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const wasBusy = useRef(false);
  const saveTimer = useRef<any>(null);
  const setDraft = (v: string) => {
    setDraftRaw(v);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { if (v) localStorage.setItem(`wl.draft.${id}`, v); else localStorage.removeItem(`wl.draft.${id}`); }, 500);
  };
  useEffect(() => {
    call("chat.get", id).then(setSnap).catch(() => setSnap(null));
    return window.wolf.on("chat", (payload) => { if (payload?.record?.id === id) setSnap(payload); });
  }, [id]);
  useEffect(() => { if (stick.current && log.current) log.current.scrollTop = log.current.scrollHeight; }, [snap?.record?.items?.length, snap?.record?.items?.[snap?.record?.items?.length - 1]?.text?.length]);
  // Read the finished reply aloud, only in the chat you're looking at.
  useEffect(() => {
    if (!snap) return;
    if (wasBusy.current && !snap.busy && readAloud && focused) {
      const last = [...snap.record.items].reverse().find((i: any) => i.kind === "agent");
      if (last?.text) speak(last.text);
    }
    wasBusy.current = snap.busy;
  }, [snap?.busy]);
  if (snap === undefined) return <div className="column"><div className="muted pad">Opening…</div></div>;
  if (snap === null) return (
    <div className="column"><div className="col-head"><span className="grow" /><span className="x on" onClick={onClose}>×</span></div>
      <div className="muted pad">This chat isn't here any more.</div></div>
  );
  const { record, busy, awaiting } = snap;
  const agent = ctx.app.agents.find((a) => a.id === record.agentID);
  const neverAsk = !!ctx.app.rules?.never_ask;
  const others = ctx.app.agents.filter((a) => a.found && a.id !== record.agentID);
  const list = ctx.app.chats.find((c) => c.id === id);
  const elsewhere = list?.activeDevice && list.activeDevice !== ctx.app.config.deviceName && !busy ? list.activeDevice : null;
  const lastError = [...record.items].reverse().find((i: any) => i.kind === "error");
  const needsSignIn = lastError && SIGN_IN.test(lastError.text) && record.items.indexOf(lastError) >= record.items.length - 3;
  const locked = (busy && !awaiting) || !!elsewhere;

  const groups: any[] = [];
  for (const item of record.items) {
    const isStep = item.kind === "tool" || item.kind === "thinking";
    const last = groups[groups.length - 1];
    if (isStep && last?.steps) last.steps.push(item);
    else if (isStep) groups.push({ key: item.id + "g", steps: [item] });
    else groups.push({ key: item.id + item.kind, item });
  }
  const send = async () => {
    if ((!draft.trim() && !files.length) || locked) return;
    const text = draft.trim();
    const sent = files;
    setDraft("");
    localStorage.removeItem(`wl.draft.${id}`);
    setFiles([]);
    setError("");
    stick.current = true;
    try {
      if (awaiting) await call("chat.reply", id, null, text);
      else await call("chat.send", id, text, await withScreen(sent));
    } catch (e: any) {
      setDraft(text);
      setFiles(sent);
      setError(errorText(e));
    }
  };
  const modes: [string, string][] = [["ask", "Ask first"], ["edits", "Auto-edit"], ["auto", "Full auto"]];
  return (
    <div className={`column ${focused ? "focused" : ""}`} onMouseDown={onFocus}>
      <header className="col-head">
        <div className="grow min0">
          {renaming !== null ? (
            <input className="field small" autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { call("chat.rename", id, renaming); setRenaming(null); } if (e.key === "Escape") setRenaming(null); }}
              onBlur={() => { if (renaming.trim()) call("chat.rename", id, renaming); setRenaming(null); }} />
          ) : <h2 className="ellip" title="Double-click to rename" onDoubleClick={() => setRenaming(record.title)}>{record.title}</h2>}
        </div>
        <Menu className="icon" label="⋯" title="More" items={[
          ["Rename…", () => setRenaming(record.title)],
          record.projectID != null ? ["Open project", () => ctx.go({ page: "project", id: String(record.projectID) })] : null,
          ["Copy the conversation", () => copy(record.items.filter((i: any) => i.kind === "user" || i.kind === "agent").map((i: any) => `${i.kind === "user" ? "You" : agent?.name ?? "AI"}: ${i.text}`).join("\n\n"))],
          null,
          ["Remove from Chats…", () => setRemoving(true)],
        ]} />
        <span className="x on" title="Close this column" onClick={onClose}>×</span>
      </header>
      <div className="col-tools">
        {others.length ? (
          <select className="pill" value="" disabled={locked} onChange={(e) => { if (e.target.value === "+") ctx.go({ page: "settings", tab: "agents" }); else if (e.target.value) call("chat.switchAgent", id, e.target.value); }} title="Hand this chat to another AI. It gets the conversation so far.">
            <option value="">{agent?.name ?? record.agentID} · Continue with…</option>
            {others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            <option value="+">Set up more AIs…</option>
          </select>
        ) : <span className="tag">{agent?.name ?? record.agentID}</span>}
        <button className="pill" disabled={busy} onClick={() => setPicking(true)} title="This chat's project">{record.projectID == null ? "Add to a project…" : `▸ ${record.projectName}`}</button>
        <ModelMenu agentID={record.agentID} model={record.model} effort={record.effort} disabled={busy} onChange={(m, e) => call("chat.set", id, { model: m, effort: e })} />
        {neverAsk ? <span className="pill static" title="Every chat runs without asking (Settings › Rules).">⚡ Never asks</span> : (
          <select className="pill" value={record.mode} onChange={(e) => { if (e.target.value === "rules") ctx.go({ page: "settings", tab: "rules" }); else call("chat.set", id, { mode: e.target.value }); }} title="How much it may do without asking">
            {modes.map(([m, label]) => <option key={m} value={m}>{label}</option>)}
            <option value="rules">Rules for every chat…</option>
          </select>
        )}
        <SaveBadge save={snap.saveState ?? list?.saveState} />
      </div>
      {elsewhere ? <div className="bar-note warn">Working on {elsewhere} right now. You can send again when it's done there.</div> : null}
      <div className="log" ref={log} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
        <div className="wrap">
          {!record.items.length ? <p className="sub">Nothing here yet.</p> : null}
          {groups.map((g) => {
            if (g.steps) return <StepGroup key={g.key} items={g.steps} />;
            const item = g.item;
            if (item.kind === "user") return <div key={g.key} className="msg user"><Markdown text={item.text} /></div>;
            if (item.kind === "agent") return <div key={g.key} className="msg"><Markdown text={item.text} /></div>;
            if (item.kind === "approval") {
              if (item.status !== "pending") return <div key={g.key} className="msg note">{item.status === "allowed" ? "Allowed" : "Not allowed"}: {item.text}</div>;
              return (
                <div key={g.key} className="ask">
                  <p><b>Allow this step?</b> {item.text}</p>
                  {item.detail ? <pre>{item.detail}</pre> : null}
                  <button className="btn primary" onClick={() => call("chat.answer", id, item.id, true)}>Allow</button>
                  <button className="btn" onClick={() => call("chat.answer", id, item.id, true, true)}>Always allow</button>
                  <button className="btn" onClick={() => call("chat.answer", id, item.id, false)}>Don't allow</button>
                </div>
              );
            }
            return <div key={g.key} className={`msg ${item.kind === "error" ? "error" : "note"}`}>{item.text}</div>;
          })}
          {awaiting ? <div className="msg note">↳ {agent?.name ?? "The AI"} is waiting for your answer. Type it below.</div> : null}
          {busy && !awaiting && !record.items.some((i: any) => i.status === "running") && record.items[record.items.length - 1]?.kind === "user"
            ? <div className="msg note"><span className="spin" /> Starting {agent?.name ?? "the AI"}…</div> : null}
          {busy && !awaiting && record.items[record.items.length - 1]?.kind !== "user" && !record.items.some((i: any) => i.status === "running" || i.status === "pending")
            ? <div className="msg note"><span className="spin" /> Working…</div> : null}
        </div>
      </div>
      {agent && !agent.found ? (
        <div className="bar-note">{agent.name} isn't set up {isWeb ? "on the server" : "on this computer"}.
          {" "}<span className="link" onClick={() => ctx.go({ page: "settings", tab: "agents" })}>Set it up</span>
          {others.length ? <> or continue with {others.slice(0, 3).map((a, i) => <span key={a.id}>{i ? ", " : " "}<span className="link" onClick={() => call("chat.switchAgent", id, a.id)}>{a.name}</span></span>)}</> : null}
        </div>
      ) : null}
      {needsSignIn ? <div className="bar-note bad">{agent?.name ?? "This AI"} needs to sign in {isWeb ? "on the server" : ""}. <span className="link" onClick={() => ctx.go({ page: "settings", tab: "agents" })}>Sign in</span></div> : null}
      {error ? <div className="bar-note bad">{error}</div> : null}
      <footer className="chat-foot">
        <Composer id={id} value={draft} setValue={setDraft} files={files} setFiles={setFiles} onSend={send} onStop={() => call("chat.stop", id)}
          busy={busy && !awaiting} locked={locked} projectID={record.projectID} autoFocus={focused}
          placeholder={awaiting ? "Your answer…" : `Message ${agent?.name ?? "the agent"}…`} />
      </footer>
      {picking ? <ProjectPicker ctx={ctx} current={record.projectID} close={() => setPicking(false)} pick={(p) => call("chat.attach", id, refOf(p))} /> : null}
      {removing ? (
        <Sheet close={() => setRemoving(false)} form>
          <h3>Remove “{record.title}” from Chats?</h3>
          <p className="sub">It goes away on every device. The copy saved in its project's logbook stays.</p>
          <div className="row end"><button className="btn" onClick={() => setRemoving(false)}>Cancel</button>
            <button className="btn danger" onClick={() => { call("chat.remove", id); setRemoving(false); onClose(); }}>Remove</button></div>
        </Sheet>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------- a new chat
export function NewChatColumn({ ctx, draftID, project: initial, newProject, onStarted, onClose, focused, onFocus, solo }: {
  ctx: Ctx; draftID: string; project?: any; newProject?: boolean; onStarted: (chatID: string) => void; onClose?: () => void; focused: boolean; onFocus: () => void; solo?: boolean;
}) {
  const ready = ctx.app.agents.filter((a) => a.found);
  const [agentID, setAgentID] = useState(ready.find((a) => a.id === ctx.app.config.agentID)?.id ?? ready[0]?.id ?? "");
  const [project, setProject] = useState<any>(initial ?? null);
  const [naming, setNaming] = useState(!!newProject);
  const [newName, setNewName] = useState("");
  const [draft, setDraftRaw] = useState(() => localStorage.getItem(draftKey(draftID)) ?? "");
  const [files, setFiles] = useState<string[]>([]);
  const [models, setModels] = useLocal<Record<string, { model?: string; effort?: string }>>("wl.chat.models", {});
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const timer = useRef<any>(null);
  useEffect(() => { if (initial !== undefined) { setProject(initial); setNaming(!!newProject); } }, [initial?.id, newProject]);
  useEffect(() => { if (!agentID && ready[0]) setAgentID(ready[0].id); }, [ready.length]);
  const setDraft = (v: string) => {
    setDraftRaw(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => localStorage.setItem(draftKey(draftID), v), 600);
  };
  const open = openProjects(ctx);
  const chips = open.slice(0, 6);
  if (project && !chips.some((p) => p.id === project.id)) chips.unshift(project);
  const recent = open.filter((p) => lastUsed(ctx, p) > 0).slice(0, 3);
  const loose = ctx.app.chats.filter((c) => c.projectID == null).slice(0, 3);
  const agent = ready.find((a) => a.id === agentID);
  const choice = models[agentID] ?? {};

  const start = async () => {
    if ((!draft.trim() && !files.length) || !agent || starting || (naming && !newName.trim())) return;
    setStarting(true);
    setError("");
    try {
      let ref = project ? refOf(project) : undefined;
      if (naming) {
        const made = await call("hub.request", "POST", "/api/projects/start", { name: newName.trim(), description: "", north_star: "", owner: ctx.app.config.person ?? "", status: "in_progress", milestones: [], folder: "", tags: [] })
          .catch(() => call("hub.request", "POST", "/api/projects", { name: newName.trim(), path: "" }));
        const id = made?.id ?? made?.project_id ?? made?.project?.id;
        await ctx.loadProjects();
        const found = (await call("hub.get", "/api/projects?limit=500")).projects.find((p: any) => p.id === id);
        ref = found ? refOf(found) : { id, name: newName.trim(), slug: made?.slug ?? made?.project?.slug ?? String(id) };
      }
      call("config.set", { agentID: agent.id });
      const id = await call("chat.start", { agentID: agent.id, project: ref, model: choice.model, effort: choice.effort }, draft.trim(), await withScreen(files));
      localStorage.removeItem(draftKey(draftID));
      setDraftRaw("");
      setFiles([]);
      onStarted(id);
    } catch (e: any) {
      setError(errorText(e));
    } finally {
      setStarting(false);
    }
  };
  return (
    <div className={`column new ${solo ? "solo" : ""} ${focused ? "focused" : ""}`} onMouseDown={onFocus}>
      {onClose ? <header className="col-head"><span className="eyebrow grow">New chat</span><span className="x on" title="Close" onClick={onClose}>×</span></header> : null}
      <div className="new-body">
        <div className="hero">
          <div className="mark big">◭</div>
          <h1>{project ? `What's next for ${project.name}?` : naming ? "Start something new" : "What do you want to work on?"}</h1>
        </div>
        <div className="chips mid">
          <span className={`chip ${!project && !naming ? "on" : ""}`} onClick={() => { setProject(null); setNaming(false); }}>No project</span>
          {chips.map((p) => <span key={p.id} className={`chip ${project?.id === p.id && !naming ? "on" : ""}`} onClick={() => { setProject(p); setNaming(false); }}>{p.name}</span>)}
          <span className="chip" onClick={() => setPicking(true)}>More…</span>
          <span className={`chip accent ${naming ? "on" : ""}`} onClick={() => { setNaming(true); setProject(null); }}>+ New project</span>
        </div>
        {naming ? <input className="field name" autoFocus placeholder="Name the new project" value={newName} onChange={(e) => setNewName(e.target.value)} /> : null}
        <Composer id={`new-${draftID}`} big value={draft} setValue={setDraft} files={files} setFiles={setFiles} onSend={start} locked={starting}
          placeholder={agent ? `Message ${agent.name}…` : "Message…"} projectID={project?.id} autoFocus={focused}
          left={(
            <select className="pill strong" value={agentID} onChange={(e) => { if (e.target.value === "+") ctx.go({ page: "settings", tab: "agents" }); else setAgentID(e.target.value); }}>
              {ready.length ? ready.map((a) => <option key={a.id} value={a.id}>{a.name}</option>) : <option value="">No AI tool found</option>}
              <option value="+">Set up more AIs…</option>
            </select>
          )}
          right={<ModelMenu agentID={agentID} model={choice.model} effort={choice.effort} onChange={(m, e) => setModels({ ...models, [agentID]: { model: m, effort: e } })} />} />
        {error ? <div className="pill-msg bad">{error}</div> : null}
        {!ready.length ? (
          <div className="notice">
            <b>No AI tool found {isWeb ? "on the server" : "on this computer"}</b>
            <p>Wolf Leader runs the AI tools you already use. Set one up, then come back.</p>
            <button className="btn primary" onClick={() => ctx.go({ page: "settings", tab: "agents" })}>Set up AI tools</button>
          </div>
        ) : null}
        {!project && !naming && !draft && (recent.length || loose.length) ? (
          <div className="pickup">
            <div className="eyebrow">Pick up where you left off</div>
            {recent.map((p) => (
              <div className="card row" key={p.id}>
                <div className="grow min0 click" onClick={() => ctx.go({ page: "project", id: String(p.id) })}>
                  <b className="ellip">{p.name}</b>
                  <div className="sub ellip">{pulse(ctx, p).line}</div>
                </div>
                <span className="faint">{when(lastUsed(ctx, p) - 978307200)}</span>
                <button className="btn" onClick={() => resume(ctx, p)}>Continue</button>
              </div>
            ))}
            {loose.map((c) => (
              <div className="card row" key={c.id}>
                <div className="grow min0 click" onClick={() => ctx.openChat(c.id)}>
                  <b className="ellip">{c.title}</b>
                  <div className="sub ellip">Not in a project · {c.messages} message{c.messages === 1 ? "" : "s"}</div>
                </div>
                <span className="faint">{when(c.updated)}</span>
                <button className="btn" onClick={() => ctx.openChat(c.id)}>Open</button>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      {picking ? <ProjectPicker ctx={ctx} current={project?.id} close={() => setPicking(false)} pick={(p) => { setProject(p); setNaming(false); }} /> : null}
    </div>
  );
}

// ------------------------------------------------------------- the deck
const GROUP_COLORS = ["#5b9dff", "#f5b942", "#4ade80", "#f472b6", "#a78bfa", "#22d3ee", "#fb923c", "#f87171"];
export function ChatDeck({ ctx }: { ctx: Ctx }) {
  const { deck } = ctx;
  const [collapsed, setCollapsed] = useLocal<number[]>("wl.deck.collapsed", []);
  const known = useMemo(() => new Set(ctx.app.chats.map((c) => c.id)), [ctx.app.chats]);
  const scroller = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(window.innerWidth < 900);
  useEffect(() => {
    const fn = () => setNarrow(window.innerWidth < 900);
    window.addEventListener("resize", fn);
    return () => window.removeEventListener("resize", fn);
  }, []);
  useEffect(() => { if (ctx.app.chats.length) deck.prune(known); }, [known]);
  // Open a chat: scroll to it, and open its group if it was folded.
  useEffect(() => {
    if (!deck.focus) return;
    const chat = ctx.app.chats.find((c) => c.id === deck.focus);
    if (chat?.projectID != null && collapsed.includes(chat.projectID)) setCollapsed(collapsed.filter((x) => x !== chat.projectID));
    setTimeout(() => document.getElementById(`col-${deck.focus}`)?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" }), 60);
  }, [deck.focus]);

  // Columns grouped by project, in the order the groups were first opened.
  const groups: { key: string; projectID: number | null; name: string; ids: string[] }[] = [];
  for (const id of deck.open) {
    const chat = ctx.app.chats.find((c) => c.id === id);
    const pid = chat?.projectID ?? null;
    const key = pid == null ? "none" : String(pid);
    let group = groups.find((g) => g.key === key);
    if (!group) groups.push((group = { key, projectID: pid, name: chat?.projectName ?? "Not in a project", ids: [] }));
    group.ids.push(id);
  }
  const color = (pid: number | null) => (pid == null ? "var(--border)" : GROUP_COLORS[Math.abs(pid) % GROUP_COLORS.length]);
  const drafts = deck.drafts.length || deck.open.length ? deck.drafts : ["launch"];
  const solo = !deck.open.length && drafts.length === 1;

  if (narrow) {
    // A phone or small window: one column at a time, with the open chats as tabs.
    const current = deck.focus && (deck.open.includes(deck.focus) || drafts.includes(deck.focus)) ? deck.focus : deck.open[deck.open.length - 1] ?? drafts[0];
    return (
      <div className="deck narrow">
        {deck.open.length ? (
          <div className="deck-tabs">
            {deck.open.map((id) => { const c = ctx.app.chats.find((x) => x.id === id); return <span key={id} className={`chip ${id === current ? "on" : ""}`} onClick={() => deck.setFocus(id)}>{oneLine(c?.title ?? "Chat", 24)}</span>; })}
            <span className="chip accent" onClick={() => ctx.newChat()}>＋</span>
          </div>
        ) : null}
        {deck.open.includes(current) ? <ChatColumn ctx={ctx} id={current} focused onFocus={() => {}} onClose={() => deck.close(current)} />
          : <NewChatColumn ctx={ctx} draftID={current} project={ctx.route.project} newProject={ctx.route.newProject} focused solo onFocus={() => {}} onStarted={(id) => deck.became(current, id)} />}
      </div>
    );
  }
  return (
    <div className={`deck ${solo ? "solo" : ""}`} ref={scroller} onWheel={(e) => { if (!solo && Math.abs(e.deltaY) > Math.abs(e.deltaX) && (e.target as HTMLElement).closest(".log, textarea, .new-body") == null) scroller.current!.scrollLeft += e.deltaY; }}>
      {groups.map((g) => {
        const folded = g.projectID != null && collapsed.includes(g.projectID);
        return (
          <div key={g.key} className={`group-tabs ${folded ? "folded" : ""}`} style={{ borderColor: color(g.projectID) }}>
            <div className="group-tab" style={{ background: g.projectID == null ? "var(--raised)" : color(g.projectID), color: g.projectID == null ? "var(--muted)" : "#07101f" }}
              onClick={() => g.projectID != null && setCollapsed(folded ? collapsed.filter((x) => x !== g.projectID) : [...collapsed, g.projectID])}>
              <span className="ellip">{g.name}</span><span>{g.ids.length}</span>{g.projectID != null ? <span>{folded ? "▸" : "▾"}</span> : null}
            </div>
            {folded ? <div className="folded-name" onClick={() => setCollapsed(collapsed.filter((x) => x !== g.projectID))}>{g.name}</div> : (
              <div className="group-cols">
                {g.ids.map((id) => (
                  <div key={id} id={`col-${id}`} className="col-slot">
                    <ChatColumn ctx={ctx} id={id} focused={deck.focus === id} onFocus={() => deck.setFocus(id)} onClose={() => deck.close(id)} />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {drafts.map((d) => (
        <div key={d} id={`col-${d}`} className={`col-slot ${solo ? "solo" : ""}`}>
          <NewChatColumn ctx={ctx} draftID={d} solo={solo} project={deck.focus === d ? ctx.route.project : undefined} newProject={deck.focus === d ? ctx.route.newProject : undefined}
            focused={deck.focus === d || solo} onFocus={() => deck.setFocus(d)} onStarted={(id) => deck.became(d, id)}
            onClose={solo ? undefined : () => deck.closeDraft(d)} />
        </div>
      ))}
      {!solo ? <div className="deck-add" title="Another new chat" onClick={() => deck.addDraft()}>＋</div> : null}
    </div>
  );
}

// ------------------------------------------------------- every chat
export function ChatRow({ ctx, chat, showProject }: { ctx: Ctx; chat: any; showProject?: boolean }) {
  const agent = ctx.app.agents.find((a) => a.id === chat.agentID);
  return (
    <div className="row click line" onClick={() => ctx.openChat(chat.id)}>
      <div className="grow min0">
        <b className="ellip">{chat.title}</b>
        <div className="sub ellip">{[agent?.name ?? chat.agentID, showProject ? chat.projectName : null, `${chat.messages} message${chat.messages === 1 ? "" : "s"}`, chat.device && chat.device !== ctx.app.config.deviceName ? `last on ${chat.device}` : null].filter(Boolean).join(" · ")}</div>
      </div>
      {chat.running ? <span className="tag warn">Working</span> : chat.activeDevice && chat.activeDevice !== ctx.app.config.deviceName ? <span className="tag warn">Working on {chat.activeDevice}</span> : null}
      <span className="faint">{when(chat.updated)}</span>
      <span className="faint">›</span>
    </div>
  );
}

export function AllChats({ ctx }: { ctx: Ctx }) {
  const loose = ctx.app.chats.filter((c) => c.projectID == null);
  const byProject = new Map<number, any[]>();
  for (const c of ctx.app.chats) if (c.projectID != null) byProject.set(c.projectID, [...(byProject.get(c.projectID) ?? []), c]);
  const [outside, setOutside] = useState<any[] | null>(null);
  const [agentFor, setAgentFor] = useState<any>(null);
  const [busy, setBusy] = useState("");
  useEffect(() => { hub.get("/api/chats?limit=40").then((d) => setOutside((Array.isArray(d) ? d : d?.chats ?? []).filter((c: any) => !String(c.session_id ?? c.external_id ?? "").startsWith("wolf-chat-")))).catch(() => setOutside([])); }, []);
  const ready = ctx.app.agents.filter((a) => a.found);
  return (
    <div className="page">
      <div className="row head"><div className="grow"><div className="eyebrow">Chats</div><h1>All chats</h1></div><button className="btn primary" onClick={() => ctx.newChat()}>New chat</button></div>
      <p className="sub">Every chat with every AI, on every device. Each reply is saved to Wolf Leader as it happens, so you can pick a chat up anywhere, or with another AI.</p>
      <section className="group"><div className="group-head"><div className="grow"><div className="group-title">Not in a project yet</div></div></div>
        <div className="group-body">{loose.length ? loose.map((c) => <ChatRow key={c.id} ctx={ctx} chat={c} />) : <p className="sub">None.</p>}</div></section>
      {[...byProject.entries()].map(([pid, chats]) => (
        <ProjectChatGroup key={pid} ctx={ctx} pid={pid} chats={chats} />
      ))}
      <section className="group">
        <div className="group-head"><div className="grow"><div className="group-title">From your other AI tools</div><div className="sub">Chats Wolf Leader saved from Claude Code, Codex, Cursor and others. Continue one here with any AI.</div></div></div>
        <div className="group-body">
          {outside === null ? <p className="sub">Loading…</p> : outside.length ? outside.map((c) => (
            <div className="row line" key={c.id}>
              <div className="grow min0"><b className="ellip">{c.title || "Untitled chat"}</b><div className="sub ellip">{[c.source ?? c.ide, c.project_name, c.device_name].filter(Boolean).join(" · ")}</div></div>
              <span className="faint">{c.happened_at || c.created_at ? new Date(c.happened_at ?? c.created_at).toLocaleDateString() : ""}</span>
              <button className="btn" disabled={!ready.length || !!busy} onClick={() => setAgentFor(c)}>{busy === String(c.id) ? "…" : "Continue"}</button>
            </div>
          )) : <p className="sub">None found.</p>}
        </div>
      </section>
      {agentFor ? (
        <Sheet close={() => setAgentFor(null)} form>
          <h3>Continue “{oneLine(agentFor.title, 60)}” with…</h3>
          {ready.map((a) => (
            <div key={a.id} className="nav" onClick={async () => {
              setBusy(String(agentFor.id));
              const chat = agentFor;
              setAgentFor(null);
              try { ctx.openChat(await call("chat.import", chat.id, a.id)); } finally { setBusy(""); }
            }}>{a.name}<span className="grow" /><span className="faint">{a.company}</span></div>
          ))}
        </Sheet>
      ) : null}
    </div>
  );
}
function ProjectChatGroup({ ctx, pid, chats }: { ctx: Ctx; pid: number; chats: any[] }) {
  const [all, setAll] = useState(false);
  return (
    <section className="group">
      <div className="group-head"><div className="grow"><div className="group-title">{chats[0].projectName}</div><div className="sub">{chats.length} chat{chats.length === 1 ? "" : "s"}</div></div>
        <button className="btn" onClick={() => ctx.go({ page: "project", id: String(pid) })}>Open project</button></div>
      <div className="group-body">{(all ? chats : chats.slice(0, 8)).map((c) => <ChatRow key={c.id} ctx={ctx} chat={c} />)}
        {chats.length > 8 ? <span className="link small" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${chats.length}`}</span> : null}</div>
    </section>
  );
}

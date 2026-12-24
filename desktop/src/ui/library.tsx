// The Library: what every chat can draw on, and the hub's housekeeping. Skills, what Wolf Leader
// knows about each person, bringing in history from other AIs, connecting AI tools, backups,
// cleaning up duplicate projects, and snippets you reuse.
import { useEffect, useRef, useState } from "react";
import { call, copy, enc, errorText, Group, hub, Line, Markdown, oneLine, Sheet, whenISO } from "./kit";
import type { Ctx } from "./state";

const get = hub.get;
const send = hub.send;

export function Library({ ctx }: { ctx: Ctx }) {
  const tab = ctx.route.tab ?? "skills";
  const tabs: [string, string][] = [["skills", "Skills"], ["people", "People"], ["bring-in", "Bring in"], ["tools", "AI tools"], ["backups", "Backups"], ["cleanup", "Cleanup"], ["snippets", "Snippets"]];
  return (
    <div className="page">
      <div className="eyebrow">Library</div>
      <div className="tabs">{tabs.map(([id, label]) => <span key={id} className={`tab ${tab === id ? "on" : ""}`} onClick={() => ctx.go({ page: "library", tab: id }, true)}>{label}</span>)}</div>
      {tab === "people" ? <People ctx={ctx} />
        : tab === "bring-in" ? <BringIn ctx={ctx} />
        : tab === "tools" ? <Tools ctx={ctx} />
        : tab === "backups" ? <Backups />
        : tab === "cleanup" ? <Cleanup ctx={ctx} />
        : tab === "snippets" ? <Snippets ctx={ctx} />
        : <Skills ctx={ctx} />}
    </div>
  );
}

// ----------------------------------------------------------------- skills
const toBase64 = (buf: ArrayBuffer) => {
  let s = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

function Skills({ ctx }: { ctx: Ctx }) {
  const [skills, setSkills] = useState<any[]>([]);
  const [open, setOpen] = useState<any>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [retry, setRetry] = useState<{ body: any; name: string } | null>(null);
  const zip = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const rules = ctx.app.rules ?? {};
  const load = () => get("/api/skills").then((d) => setSkills(Array.isArray(d) ? d : d?.skills ?? [])).catch(() => {});
  useEffect(() => { load(); }, []);
  // None chosen yet means every skill except the two the app does on its own.
  const chosen: string[] = Array.isArray(rules.skills) ? rules.skills : skills.map((s) => s.name).filter((n) => !["wolfhowl", "wolfeat"].includes(n));
  const toggle = async (skill: string, on: boolean) => {
    const next = on ? [...new Set([...chosen, skill])] : chosen.filter((s) => s !== skill);
    await send("PUT", "/api/chat-rules", { never_ask: !!rules.never_ask, default_mode: rules.default_mode ?? "ask", rules: rules.rules ?? "", skills: next, hub_tools: rules.hub_tools !== false }).catch(() => {});
    ctx.setApp(await call("refresh"));
  };
  const create = async () => {
    try {
      await send("POST", "/api/skills", { name: name.trim(), description: description.trim() });
      setAdding(false);
      setName("");
      setDescription("");
      await load();
    } catch {
      setNote("Couldn't make that skill. Use a short name with letters, numbers and dashes, and one that isn't taken.");
    }
  };
  const importBody = async (body: any, label: string) => {
    setNote(`Bringing in ${label}…`);
    try {
      const r = await send("POST", "/api/skills/import", body);
      setNote(r?.message ?? `Imported ${label}.`);
      setRetry(null);
      load();
    } catch (e) {
      const text = errorText(e);
      if (/409|already exists/i.test(text)) { setRetry({ body, name: label }); setNote(""); }
      else setNote(text);
    }
  };
  const fromZip = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) await importBody({ archive_base64: toBase64(await f.arrayBuffer()), filename: f.name }, f.name);
    if (zip.current) zip.current.value = "";
  };
  const fromFolder = async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    const root = (list[0] as any).webkitRelativePath?.split("/")[0] ?? "";
    const out = await Promise.all(list.map(async (f) => ({ path: String((f as any).webkitRelativePath || f.name).split("/").slice(1).join("/") || f.name, content_base64: toBase64(await f.arrayBuffer()) })));
    await importBody({ name: root || undefined, filename: root, files: out }, root || "the folder");
    if (folder.current) folder.current.value = "";
  };
  const removePicked = async () => {
    setConfirmRemove(false);
    for (const n of picked) await send("DELETE", `/api/skills/${enc(n)}`).catch(() => {});
    setPicked([]);
    load();
  };
  return (
    <>
      <div className="row head">
        <div className="grow"><h1>Skills</h1><p className="sub">Your skills, kept in one place. Wolf Leader hands the chosen ones to every AI, so a skill you write once works everywhere.</p></div>
        <input ref={zip} type="file" accept=".zip,.skill,.md" multiple hidden onChange={(e) => fromZip(e.target.files)} />
        <input ref={folder} type="file" hidden multiple {...({ webkitdirectory: "", directory: "" } as any)} onChange={(e) => fromFolder(e.target.files)} />
        <button className="btn" onClick={() => zip.current?.click()}>Import ZIP…</button>
        <button className="btn" onClick={() => folder.current?.click()}>Import folder…</button>
        <button className="btn primary" onClick={() => setAdding(true)}>Add skill</button>
      </div>
      {note ? <div className="pill-msg">{note}</div> : null}
      {retry ? <div className="row line"><p className="grow">A skill called {retry.name} is already in the library. Replace it?</p>
        <button className="btn" onClick={() => setRetry(null)}>Keep the old one</button>
        <button className="btn primary" onClick={() => importBody({ ...retry.body, overwrite: true }, retry.name)}>Replace</button></div> : null}
      <Group title="Your skills" subtitle={`${skills.length} in the library.`} icon="▧">
        {picked.length ? <div className="row"><span className="grow">{picked.length} selected</span>
          <button className="btn" onClick={() => setPicked([])}>Clear</button>
          <button className="btn danger" onClick={() => setConfirmRemove(true)}>Remove {picked.length}</button></div> : null}
        {confirmRemove ? <div className="row line"><p className="grow">Remove {picked.length} skill{picked.length === 1 ? "" : "s"} from the library, for every device?</p>
          <button className="btn" onClick={() => setConfirmRemove(false)}>Keep</button><button className="btn danger" onClick={removePicked}>Remove</button></div> : null}
        {skills.map((s) => (
          <div className="row line" key={s.id ?? s.name}>
            <input type="checkbox" title="Select" checked={picked.includes(s.name)} onChange={(e) => setPicked(e.target.checked ? [...picked, s.name] : picked.filter((x) => x !== s.name))} />
            <div className="grow min0 click" onClick={() => setOpen(s)}><b>{s.name}</b><div className="sub clamp2">{s.description}</div></div>
            <label className="check" title="Give this skill to every chat"><input type="checkbox" checked={chosen.includes(s.name)} onChange={(e) => toggle(s.name, e.target.checked)} /> Every chat</label>
          </div>
        ))}
        {!skills.length ? <p className="sub">No skills yet. Add one, or import a ZIP or folder.</p> : null}
      </Group>
      {adding ? (
        <Sheet close={() => setAdding(false)} form>
          <h3>New skill</h3>
          <label>Name<input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="for example: weekly-report" /></label>
          <label>When should an AI use it?<textarea className="field area" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          <div className="row end"><button className="btn" onClick={() => setAdding(false)}>Cancel</button><button className="btn primary" disabled={!name.trim()} onClick={create}>Create</button></div>
        </Sheet>
      ) : null}
      {open ? <SkillSheet skill={open} close={() => { setOpen(null); load(); }} /> : null}
    </>
  );
}
function SkillSheet({ skill, close }: { skill: any; close: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    get(`/api/skills/${enc(skill.name)}/files/SKILL.md`).then((d) => { setText(d?.content ?? ""); setSaved(d?.content ?? ""); }).catch(() => { setText(""); });
  }, [skill.name]);
  const save = async () => {
    await send("PUT", `/api/skills/${enc(skill.name)}/files/SKILL.md`, { content: text ?? "" });
    setSaved(text ?? "");
    setEditing(false);
  };
  return (
    <Sheet close={close} wide>
      <div className="row">
        <h3 className="grow ellip">{skill.name}</h3>
        {editing ? <><button className="btn" onClick={() => { setText(saved); setEditing(false); }}>Cancel</button><button className="btn primary" disabled={text === saved} onClick={save}>Save</button></>
          : <><button className="btn" onClick={() => setEditing(true)}>Edit</button><button className="btn" onClick={() => setConfirming(true)}>Delete</button><button className="btn" onClick={close}>Close</button></>}
      </div>
      {confirming ? (
        <div className="row line"><p className="grow">Delete {skill.name} from the library, for every device?</p>
          <button className="btn" onClick={() => setConfirming(false)}>Keep</button>
          <button className="btn danger" onClick={async () => { await send("DELETE", `/api/skills/${enc(skill.name)}`).catch(() => {}); close(); }}>Delete</button></div>
      ) : null}
      <div className="sheet-list">
        {text === null ? <p className="sub">Loading…</p>
          : editing ? <textarea className="field area code" rows={22} value={text} onChange={(e) => setText(e.target.value)} />
          : <Markdown text={text.replace(/^---[\s\S]*?---\s*/, "")} />}
      </div>
    </Sheet>
  );
}

// ----------------------------------------------------------------- people
function People({ ctx }: { ctx: Ctx }) {
  const owners = ctx.owners;
  const [person, setPerson] = useState<string>(ctx.app.config.person ?? "");
  const [profile, setProfile] = useState<any>(null);
  const [text, setText] = useState("");
  const [kind, setKind] = useState("");
  const [editing, setEditing] = useState<any>(null);
  const [managing, setManaging] = useState(false);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!person && owners.length) setPerson(owners.find((o) => String(ctx.app.config.deviceName).toLowerCase().includes(o.toLowerCase())) ?? owners[0]);
  }, [owners.join()]);
  const load = () => (person ? get(`/api/people/${enc(person)}/profile`).then(setProfile).catch(() => setProfile(null)) : undefined);
  useEffect(() => { setProfile(null); load(); }, [person]);
  const add = async () => {
    if (!text.trim() || !person) return;
    const body: any = { text: text.trim(), source: "manual" };
    if (kind) body.kind = kind;
    await send("POST", `/api/people/${enc(person)}/profile`, body).catch(() => {});
    setText("");
    load();
  };
  const kinds: Record<string, string> = profile?.kinds ?? {};
  return (
    <>
      <div className="row head">
        <div className="grow"><h1>People</h1><p className="sub">What Wolf Leader knows about each person. It goes to every AI at the start of a chat, so you never explain yourself twice.</p></div>
        <select className="pill" value={person} onChange={(e) => setPerson(e.target.value)}>{owners.map((o) => <option key={o} value={o}>{o}</option>)}</select>
        <button className="btn" onClick={() => setManaging(true)}>People…</button>
      </div>
      {note ? <div className="pill-msg">{note}</div> : null}
      {!owners.length ? <p className="sub">This hub has no people set up yet. Add one with People….</p> : null}
      {profile ? (
        <>
          <section className="group">
            <div className="row">
              <select className="pill" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Let Wolf Leader sort it</option>
                {Object.entries(kinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
              <input className="field grow" placeholder={`Something lasting about ${person}`} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
              <button className="btn primary" disabled={!text.trim()} onClick={add}>Add</button>
            </div>
            <div className="row">
              <button className="btn" onClick={() => setAsking(true)}>Fill in with any AI chat…</button>
              <button className="btn" onClick={async () => { try { copy(await fetchText(`/api/people/${enc(person)}/profile.md`)); setNote("profile.md copied."); } catch (e) { setNote(errorText(e)); } }}>Copy profile.md</button>
            </div>
          </section>
          {(profile.sections ?? []).map((s: any) => (
            <Group key={s.kind} title={s.title} subtitle={`${s.items.length} item${s.items.length === 1 ? "" : "s"}`}>
              {s.items.map((item: any) => (
                <div className="row line" key={item.id}>
                  {editing?.id === item.id ? (
                    <>
                      <textarea className="field area grow" rows={3} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
                      <button className="btn primary" onClick={async () => { await send("PUT", `/api/profile-items/${item.id}`, { text: editing.text }).catch(() => {}); setEditing(null); load(); }}>Save</button>
                      <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <div className="grow min0"><Markdown text={item.text} /></div>
                      <select className="pill" value={s.kind} title="Move to another section" onChange={async (e) => { await send("PUT", `/api/profile-items/${item.id}`, { kind: e.target.value }).catch(() => {}); load(); }}>
                        {Object.entries(kinds).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                      </select>
                      <button className="btn" onClick={() => setEditing({ id: item.id, text: item.text })}>Edit</button>
                      <button className="btn" onClick={async () => { await send("DELETE", `/api/profile-items/${item.id}`).catch(() => {}); load(); }}>Remove</button>
                    </>
                  )}
                </div>
              ))}
              {!s.items.length ? <p className="sub">Nothing yet.</p> : null}
            </Group>
          ))}
        </>
      ) : null}
      {managing ? <OwnersSheet ctx={ctx} close={() => setManaging(false)} /> : null}
      {asking && person ? <ProfileFromAI person={person} kinds={kinds} close={() => { setAsking(false); load(); }} /> : null}
    </>
  );
}
const fetchText = async (path: string) => {
  const d = await get(path);
  return typeof d === "string" ? d : d?.text ?? d?.markdown ?? JSON.stringify(d, null, 2);
};

function OwnersSheet({ ctx, close }: { ctx: Ctx; close: () => void }) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const [removing, setRemoving] = useState<{ name: string; moveTo: string } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { get("/api/owners").then((d) => setCounts(d?.counts ?? {})).catch(() => {}); }, [ctx.owners.join()]);
  const run = async (work: () => Promise<any>) => {
    setError("");
    try { await work(); } catch (e) { setError(errorText(e)); }
    await ctx.loadProjects();
  };
  return (
    <Sheet close={close} form>
      <h3>People on this hub</h3>
      <p className="sub">Projects belong to a person. Everyone's profile is kept separately.</p>
      {ctx.owners.map((o) => (
        <div className="row line" key={o}>
          {renaming?.from === o ? <>
            <input className="field grow" autoFocus value={renaming.to} onChange={(e) => setRenaming({ ...renaming, to: e.target.value })} />
            <button className="btn primary" disabled={!renaming.to.trim()} onClick={() => { const r = renaming; setRenaming(null); run(() => send("PUT", `/api/owners/${enc(r.from)}`, { name: r.to.trim() })); }}>Rename</button>
            <button className="btn" onClick={() => setRenaming(null)}>Cancel</button>
          </> : <>
            <b className="grow">{o}</b><span className="faint">{counts[o] ?? 0} projects</span>
            <button className="btn" onClick={() => setRenaming({ from: o, to: o })}>Rename</button>
            <button className="btn" onClick={() => setRemoving({ name: o, moveTo: "" })}>Remove</button>
          </>}
        </div>
      ))}
      {removing ? <div className="row line">
        <span className="grow">Remove {removing.name}? Their projects go to</span>
        <select className="pill" value={removing.moveTo} onChange={(e) => setRemoving({ ...removing, moveTo: e.target.value })}>
          <option value="">No owner</option>{ctx.owners.filter((o) => o !== removing.name).map((o) => <option key={o}>{o}</option>)}</select>
        <button className="btn" onClick={() => setRemoving(null)}>Keep</button>
        <button className="btn danger" onClick={() => { const r = removing; setRemoving(null); run(() => send("DELETE", `/api/owners/${enc(r.name)}${r.moveTo ? `?move_to=${enc(r.moveTo)}` : ""}`)); }}>Remove</button>
      </div> : null}
      <div className="row">
        <input className="field grow" placeholder="Add a person" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) { const n = name.trim(); setName(""); run(() => send("POST", "/api/owners", { name: n })); } }} />
        <button className="btn" disabled={!name.trim()} onClick={() => { const n = name.trim(); setName(""); run(() => send("POST", "/api/owners", { name: n })); }}>Add</button>
      </div>
      {error ? <p className="sub bad">{error}</p> : null}
      <div className="row end"><button className="btn" onClick={close}>Done</button></div>
    </Sheet>
  );
}

function ProfileFromAI({ person, kinds, close }: { person: string; kinds: Record<string, string>; close: () => void }) {
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [items, setItems] = useState<any[] | null>(null);
  const [keep, setKeep] = useState<boolean[]>([]);
  const [note, setNote] = useState("");
  useEffect(() => { get(`/api/people/${enc(person)}/profile/prompt`).then((d) => setPrompt(d?.prompt ?? "")).catch((e) => setNote(errorText(e))); }, [person]);
  const read = async () => {
    try {
      const d = await send("POST", "/api/profile/read", { text: answer });
      setItems(d?.items ?? []);
      setKeep((d?.items ?? []).map(() => true));
    } catch (e) {
      setNote(errorText(e));
    }
  };
  const save = async () => {
    const chosen = (items ?? []).filter((_, i) => keep[i]);
    await send("POST", `/api/people/${enc(person)}/profile/import`, { items: chosen }).catch((e) => setNote(errorText(e)));
    close();
  };
  return (
    <Sheet close={close} wide>
      <div className="row"><h3 className="grow">Fill in {person}'s profile with any AI chat</h3><button className="btn" onClick={close}>Close</button></div>
      <div className="sheet-list form">
        <p className="sub">1. Copy this prompt into ChatGPT, Claude or any chat that knows {person}. 2. Paste its answer below. 3. Keep what's right.</p>
        <div className="row"><button className="btn primary" disabled={!prompt} onClick={() => { copy(prompt); setNote("Prompt copied."); }}>Copy the prompt</button>{note ? <span className="tag good">{note}</span> : null}</div>
        <textarea className="field area" rows={6} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Paste the AI's answer here" />
        <div className="row"><button className="btn" disabled={!answer.trim()} onClick={read}>Read the answer</button></div>
        {items ? items.map((it, i) => (
          <label className="check big" key={i}><input type="checkbox" checked={keep[i]} onChange={(e) => setKeep(keep.map((k, j) => (j === i ? e.target.checked : k)))} />
            <span><span className="tag soft">{kinds[it.kind] ?? it.kind}</span> {it.text}</span></label>
        )) : null}
        {items ? <div className="row end"><button className="btn primary" disabled={!keep.some(Boolean)} onClick={save}>Add {keep.filter(Boolean).length} to the profile</button></div> : null}
      </div>
    </Sheet>
  );
}

// --------------------------------------------------------------- bring in
function BringIn({ ctx }: { ctx: Ctx }) {
  const [prompt, setPrompt] = useState("");
  const [source, setSource] = useState("chatgpt");
  const [answer, setAnswer] = useState("");
  const [preview, setPreview] = useState<any>(null);
  const [about, setAbout] = useState<boolean[]>([]);
  const [choices, setChoices] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { get("/api/bring-in/prompt").then((d) => setPrompt(d?.prompt ?? "")).catch(() => {}); }, []);
  const read = async () => {
    setBusy(true);
    setNote("");
    try {
      const d = await send("POST", "/api/bring-in/preview", { text: answer });
      setPreview(d);
      setAbout((d?.about_me ?? []).map(() => true));
      setChoices((d?.projects ?? []).map((p: any) => (p.match?.project_id ? `p:${p.match.project_id}` : "new")));
    } catch (e) {
      setNote(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    setBusy(true);
    try {
      const projects = (preview.projects ?? []).map((p: any, i: number) => {
        const c = choices[i];
        return c.startsWith("p:") ? { ...p, choice: "existing", project_id: Number(c.slice(2)) } : { ...p, choice: c };
      });
      const r = await send("POST", "/api/bring-in/apply", { person: ctx.app.config.person ?? ctx.owners[0] ?? "", source, about_me: (preview.about_me ?? []).filter((_: any, i: number) => about[i]), projects });
      setNote(`Brought in.${r?.made?.length ? ` New projects: ${r.made.join(", ")}.` : ""}${r?.updated?.length ? ` Added to: ${r.updated.join(", ")}.` : ""}`);
      setPreview(null);
      setAnswer("");
      ctx.loadProjects();
    } catch (e) {
      setNote(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const projects = ctx.projects.slice().sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <div className="row head"><div className="grow"><h1>Bring in</h1><p className="sub">Bring what another AI chatbot knows about you and your projects into Wolf Leader, so every AI starts with it.</p></div></div>
      {note ? <div className="pill-msg">{note}</div> : null}
      <Group title="1. Ask the chatbot" subtitle="Copy this prompt into ChatGPT, Claude or Gemini. It answers with what it knows." icon="①">
        <div className="row">
          <select className="pill" value={source} onChange={(e) => setSource(e.target.value)}><option value="chatgpt">ChatGPT</option><option value="claude">Claude</option><option value="gemini">Gemini</option><option value="other">Another AI</option></select>
          <button className="btn primary" disabled={!prompt} onClick={() => { copy(prompt); setNote("Prompt copied. Paste it into the chatbot."); }}>Copy the prompt</button>
        </div>
      </Group>
      <Group title="2. Paste its answer" icon="②">
        <textarea className="field area" rows={8} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Paste the whole answer here" />
        <div className="row"><button className="btn" disabled={!answer.trim() || busy} onClick={read}>{busy && !preview ? "Reading…" : "Read it"}</button></div>
      </Group>
      {preview ? (
        <Group title="3. Keep what's right" subtitle="Nothing is saved until you choose." icon="③">
          {(preview.about_me ?? []).length ? <div className="eyebrow">About you</div> : null}
          {(preview.about_me ?? []).map((it: any, i: number) => (
            <label className="check big" key={i}><input type="checkbox" checked={about[i]} onChange={(e) => setAbout(about.map((k, j) => (j === i ? e.target.checked : k)))} /><span><span className="tag soft">{it.kind}</span> {it.text}</span></label>
          ))}
          {(preview.projects ?? []).length ? <div className="eyebrow pad-top">Projects</div> : null}
          {(preview.projects ?? []).map((p: any, i: number) => (
            <div className="row line" key={i}>
              <div className="grow min0"><b>{p.name}</b><div className="sub clamp2">{p.what}</div>{p.notes?.length ? <div className="faint">{p.notes.length} notes{p.when ? ` · ${p.when}` : ""}</div> : null}</div>
              <select className="pill" value={choices[i]} onChange={(e) => setChoices(choices.map((c, j) => (j === i ? e.target.value : c)))}>
                <option value="new">New project</option><option value="one-offs">One-offs</option><option value="skip">Skip</option>
                <optgroup label="Add to">{projects.map((x) => <option key={x.id} value={`p:${x.id}`}>{x.name}</option>)}</optgroup>
              </select>
            </div>
          ))}
          <div className="row end"><button className="btn" onClick={() => setPreview(null)}>Cancel</button><button className="btn primary" disabled={busy} onClick={apply}>{busy ? "Saving…" : "Bring it in"}</button></div>
        </Group>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- AI tools
function Tools({ ctx }: { ctx: Ctx }) {
  const [setup, setSetup] = useState<any>(null);
  const [note, setNote] = useState("");
  useEffect(() => { get("/api/client-setup").then(setSetup).catch(() => {}); }, []);
  const ready = ctx.app.agents.filter((a) => a.found);
  return (
    <>
      <div className="row head"><div className="grow"><h1>AI tools</h1><p className="sub">Wolf Leader works with the AI tools you already use. Each connected tool saves its own chats here and reads your projects back.</p></div></div>
      {note ? <div className="pill-msg">{note}</div> : null}
      <Group title="Chat here" subtitle="AI tools this app can run for you, with your projects already loaded." icon="✦">
        {ready.map((a) => <Line key={a.id} title={a.name} detail={a.company}><span className="tag good">Ready</span></Line>)}
        {!ready.length ? <p className="sub">None yet.</p> : null}
        <div className="row"><button className="btn" onClick={() => ctx.go({ page: "settings", tab: "agents" })}>Install and sign in…</button></div>
      </Group>
      <Group title="Connect another AI tool" subtitle="Cursor, Codex, Claude Code or any MCP client, on any device. Paste this into the tool and it sets itself up." icon="⇄">
        {setup ? <>
          <Line title="Hub" detail="The address tools save to.">{setup.hub_api}</Line>
          <Line title="MCP" detail="What tools connect to for Wolf Leader's tools.">{setup.hub_mcp}</Line>
          <div className="row">
            <button className="btn primary" onClick={() => { copy(setup.agent_prompt); setNote("Setup prompt copied. Paste it into the AI tool you want to connect."); }}>Copy setup prompt</button>
            {setup.install_command ? <button className="btn" onClick={() => { copy(setup.install_command); setNote("Install command copied."); }}>Copy install command</button> : null}
          </div>
        </> : <p className="sub">Loading…</p>}
      </Group>
    </>
  );
}

// ----------------------------------------------------------------- backups
function Backups() {
  const [repos, setRepos] = useState<any>(null);
  const [note, setNote] = useState("");
  const load = () => get("/api/repos").then(setRepos).catch((e) => setNote(errorText(e)));
  useEffect(() => { load(); }, []);
  const off = repos?.offsite;
  return (
    <>
      <div className="row head"><div className="grow"><h1>Backups</h1><p className="sub">Each project's code and notes, kept as git history on the hub, with a copy off-site.</p></div>
        <button className="btn" onClick={load}>↻</button></div>
      {note ? <div className="pill-msg">{note}</div> : null}
      {repos ? <>
        <Group title="Off-site copy" subtitle="A second copy of every repo and the database, on another machine." icon="☁">
          {off?.last_good ? <Line title={off.stale ? "Out of date" : "Up to date"} detail={`Last good copy ${whenISO(off.last_good.created_at)}${off.age_hours != null ? ` (${Math.round(off.age_hours)} hours ago)` : ""} · ${off.last_good.repos ?? 0} repos to ${off.last_good.destination ?? "?"} on ${off.last_good.device_name ?? "?"}`}>
            <span className={`tag ${off.stale || off.last_failed ? "bad" : "good"}`}>{off.last_failed ? "Last run failed" : off.stale ? "Stale" : "OK"}</span>
          </Line> : <p className="sub">No off-site copy has finished yet.</p>}
          {repos.offsite_install ? <div className="row"><span className="sub grow">Set it up on the machine that keeps the copy: run the install command there.</span><button className="btn" onClick={() => { copy(String(repos.offsite_install)); setNote("Install command copied."); }}>Copy install command</button></div> : null}
        </Group>
        <Group title="Notes" subtitle="Your Obsidian notes, kept in git." icon="✎">
          {(repos.notes ?? []).map((n: any) => (
            <Line key={n.path} title={n.owner || n.path} detail={`${n.uncommitted ? `${n.uncommitted} changes not saved yet` : "Everything saved"}${n.last_commit_at ? ` · last saved ${whenISO(n.last_commit_at)}` : ""}${n.remote ? "" : " · no remote"}`}>
              <button className="btn" disabled={!n.uncommitted} onClick={async () => { try { await send("POST", "/api/notes/commit", { owner: n.owner }); setNote("Notes saved."); load(); } catch (e) { setNote(errorText(e)); } }}>Commit notes now</button>
            </Line>
          ))}
          {!(repos.notes ?? []).length ? <p className="sub">No notes folders.</p> : null}
        </Group>
        <Group title="Projects" subtitle={`${repos.counts?.versioned ?? 0} kept in git · ${repos.counts?.journal_only ?? 0} journal only`} icon="⌥">
          {(repos.projects ?? []).map((p: any) => {
            const r = p.share_repo && typeof p.share_repo === "object" ? p.share_repo : null;
            return (
              <div className="row line" key={p.project_id ?? p.slug}>
                <div className="grow min0"><b className="ellip">{p.name ?? p.slug}</b>
                  <div className="faint ellip">{[(p.folders ?? []).length ? `${p.folders.length} folder${p.folders.length === 1 ? "" : "s"}` : "", p.dirty_files ? `${p.dirty_files} unsaved file${p.dirty_files === 1 ? "" : "s"}` : "", p.howled_at ? `last saved ${whenISO(p.howled_at)}` : ""].filter(Boolean).join(" · ")}</div></div>
                <span className={`tag ${r?.exists ? "good" : "soft"}`}>{r?.exists ? `${r.commits ?? 0} commits` : "Journal only"}</span>
              </div>
            );
          })}
        </Group>
        {(repos.shared_folders ?? []).length ? <Group title="Folders shared by several projects" subtitle="Unlink a folder from the projects it doesn't belong to, on their pages." icon="⚠">
          {repos.shared_folders.map((f: any) => <Line key={f.path} title={f.path} detail={(f.projects ?? []).map((p: any) => (typeof p === "string" ? p : p.name)).join(", ")} />)}
        </Group> : null}
      </> : <p className="sub">Loading…</p>}
    </>
  );
}

// ----------------------------------------------------------------- cleanup
function Cleanup({ ctx }: { ctx: Ctx }) {
  const [groups, setGroups] = useState<any[] | null>(null);
  const [targets, setTargets] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const load = () => get("/api/projects/duplicates").then((d) => setGroups(d?.groups ?? [])).catch((e) => { setGroups([]); setNote(errorText(e)); });
  useEffect(() => { load(); }, []);
  const merge = async (g: any) => {
    const target = targets[g.key] ?? g.projects[0].id;
    try {
      await send("POST", "/api/projects/merge", { target_id: target, source_ids: g.projects.map((p: any) => p.id).filter((id: number) => id !== target) });
      setNote(`Merged into ${g.projects.find((p: any) => p.id === target)?.name}.`);
      load();
      ctx.loadProjects();
    } catch (e) {
      setNote(errorText(e));
    }
  };
  return (
    <>
      <div className="row head"><div className="grow"><h1>Cleanup</h1><p className="sub">Projects that look like the same thing saved twice. Pick the one to keep; the others' chats and memories move into it.</p></div></div>
      {note ? <div className="pill-msg">{note}</div> : null}
      {groups === null ? <p className="sub">Looking…</p> : groups.map((g) => (
        <Group key={g.key} title={g.projects[0]?.name ?? g.key} subtitle={`${g.count} projects`}>
          {g.projects.map((p: any) => (
            <label className="check big" key={p.id}><input type="radio" name={`keep-${g.key}`} checked={(targets[g.key] ?? g.projects[0].id) === p.id} onChange={() => setTargets({ ...targets, [g.key]: p.id })} />
              <span><b>{p.name}</b> <span className="faint">{p.slug} · {p.chat_count} chats · {p.memory_count} memories · {whenISO(p.updated_at)}</span></span></label>
          ))}
          <div className="row end"><button className="btn primary" onClick={() => merge(g)}>Merge into the one picked</button></div>
        </Group>
      ))}
      {groups && !groups.length ? <p className="sub">No duplicates. Everything is tidy.</p> : null}
    </>
  );
}

// --------------------------------------------------------------- snippets
function Snippets({ ctx }: { ctx: Ctx }) {
  const [snippets, setSnippets] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [language, setLanguage] = useState("");
  const [project, setProject] = useState("");
  const [copied, setCopied] = useState<number | null>(null);
  const load = () => get("/api/snippets").then((d) => setSnippets(Array.isArray(d) ? d : d?.snippets ?? [])).catch(() => {});
  useEffect(() => { load(); }, []);
  const add = async () => {
    if (!content.trim()) return;
    await send("POST", "/api/snippets", { title: title.trim() || oneLine(content, 40), language: language.trim(), content, project_id: project ? Number(project) : null }).catch(() => {});
    setTitle("");
    setContent("");
    setLanguage("");
    load();
  };
  const name = (id: number) => ctx.projects.find((p) => p.id === id)?.name;
  return (
    <>
      <div className="row head"><div className="grow"><h1>Snippets</h1><p className="sub">Text you reuse: a prompt, a command, a checklist. Kept on the hub, on every device, and one click away in every chat.</p></div></div>
      <section className="group form">
        <div className="row">
          <input className="field grow" placeholder="Name" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input className="field small" placeholder="Language (optional)" value={language} onChange={(e) => setLanguage(e.target.value)} />
          <select className="pill" value={project} onChange={(e) => setProject(e.target.value)}><option value="">Every project</option>{ctx.projects.slice().sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </div>
        <textarea className="field area" rows={4} placeholder="The text to keep" value={content} onChange={(e) => setContent(e.target.value)} />
        <div className="row end"><button className="btn primary" disabled={!content.trim()} onClick={add}>Save snippet</button></div>
      </section>
      <Group title="Saved" subtitle={`${snippets.length} snippet${snippets.length === 1 ? "" : "s"}`}>
        {snippets.map((s) => (
          <div className="row line" key={s.id}>
            <div className="grow min0"><b>{s.title || "Snippet"}</b> {s.language ? <span className="tag soft">{s.language}</span> : null} {s.project_id && name(s.project_id) ? <span className="tag soft">{name(s.project_id)}</span> : null}
              <div className="sub clamp2">{oneLine(s.content, 200)}</div></div>
            <button className="btn" onClick={() => { copy(s.content); setCopied(s.id); }}>{copied === s.id ? "Copied" : "Copy"}</button>
            <button className="btn" onClick={async () => { await send("DELETE", `/api/snippets/${s.id}`).catch(() => {}); load(); }}>Remove</button>
          </div>
        ))}
        {!snippets.length ? <p className="sub">None yet.</p> : null}
      </Group>
    </>
  );
}

// Settings, as on the Mac: General (you, this device, the look), Rules, Hub, AI tools (install,
// sign in, API keys), Sidebar and About. On the server the AI tools run there, so installing and
// signing in happen in a small terminal shown right here.
import { useEffect, useRef, useState } from "react";
import { call, copy, errorText, Group, hub, isWeb, Line, Sheet, useLocal } from "./kit";
import type { Ctx } from "./state";

export const THEMES: [string, string, string][] = [
  ["system", "Follow System", "Parakeet, light or dark to match this device."],
  ["wolf", "Wolf", "Deep navy with a blue glow, like the icon."],
  ["parakeet", "Parakeet", "Charcoal with warm coral buttons. Always dark."],
  ["halo", "Halo", "Light cream paper with pastel accents."],
  ["pack", "Pack", "Warm paper with forest green. Calm and readable."],
];
export function applyTheme(id = localStorage.getItem("wl.theme") ?? "wolf") {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = id === "system" ? (dark ? "parakeet" : "parakeet-light") : id;
}

export function Settings({ ctx }: { ctx: Ctx }) {
  const tab = ctx.route.tab ?? "general";
  const tabs: [string, string][] = [["general", "General"], ["rules", "Rules"], ["hub", "Hub"], ["agents", "AI tools"], ["sidebar", "Sidebar"], ["about", "About"]];
  return (
    <div className="page">
      <div className="eyebrow">Settings</div>
      <div className="tabs">{tabs.map(([id, label]) => <span key={id} className={`tab ${tab === id ? "on" : ""}`} onClick={() => ctx.go({ page: "settings", tab: id }, true)}>{label}</span>)}</div>
      {tab === "general" ? <General ctx={ctx} /> : null}
      {tab === "rules" ? <Rules ctx={ctx} /> : null}
      {tab === "hub" ? <HubSettings ctx={ctx} /> : null}
      {tab === "agents" ? <Agents ctx={ctx} /> : null}
      {tab === "sidebar" ? <SidebarSettings /> : null}
      {tab === "about" ? (
        <Group title="Wolf Leader" subtitle="Your projects and AI history, with any AI." icon="◭">
          <Line title="Version" detail={isWeb ? "Running on the server, opened in this browser." : "The desktop app."}>{ctx.app.version}</Line>
          {ctx.app.commit ? <Line title="Build" detail="The commit this server runs.">{ctx.app.commit.slice(0, 7)}</Line> : null}
          <Line title={isWeb ? "Runs on" : "This computer"} detail="How this device is named in your chats.">{ctx.app.config.deviceName}</Line>
          <Line title="Hub" detail="Where memories are saved.">{ctx.app.config.hubDisplay ?? ctx.app.config.hubURL}</Line>
        </Group>
      ) : null}
    </div>
  );
}

function General({ ctx }: { ctx: Ctx }) {
  const set = async (changes: any) => ctx.setApp(await call("config.set", changes));
  const [theme, setTheme] = useLocal("wl.theme", "wolf");
  useEffect(() => applyTheme(theme), [theme]);
  return (
    <>
      <Group title="You" subtitle="Every chat starts with what Wolf Leader knows about you and the project, whichever AI you use." icon="☺">
        <Line title={isWeb ? "This server is used by" : "This computer is used by"} detail="Your profile goes to every AI at the start of a chat.">
          <select className="pill" value={ctx.app.config.person ?? ""} onChange={(e) => set({ person: e.target.value || undefined })}>
            <option value="">Nobody in particular</option>
            {ctx.owners.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </Line>
        <Line title={isWeb ? "This server's name" : "This computer's name"} detail="Shown on chats so you can tell where each one ran.">
          <input className="field small" defaultValue={ctx.app.config.deviceName} onBlur={(e) => e.target.value.trim() && set({ deviceName: e.target.value.trim() })} />
        </Line>
      </Group>
      <Group title="Look" subtitle={isWeb ? "Kept in this browser." : "Kept on this computer."} icon="◐">
        <div className="theme-grid">
          {THEMES.map(([id, label, blurb]) => (
            <div key={id} className={`theme-card click ${theme === id ? "on" : ""}`} data-preview={id} onClick={() => setTheme(id)}>
              <div className="swatch"><span /><span /><span /></div>
              <b>{label}</b><span className="sub">{blurb}</span>
            </div>
          ))}
        </div>
      </Group>
    </>
  );
}

function Rules({ ctx }: { ctx: Ctx }) {
  const rules = ctx.app.rules ?? {};
  const [text, setText] = useState(String(rules.rules ?? ""));
  const [skills, setSkills] = useState<any[]>([]);
  useEffect(() => { hub.get("/api/skills").then((d) => setSkills(Array.isArray(d) ? d : d?.skills ?? [])).catch(() => {}); }, []);
  const save = async (changes: any) => {
    const next = { never_ask: !!rules.never_ask, default_mode: rules.default_mode ?? "ask", rules: rules.rules ?? "", skills: rules.skills ?? null, hub_tools: rules.hub_tools !== false, ...changes };
    if (changes.never_ask) next.default_mode = "auto";
    await hub.send("PUT", "/api/chat-rules", next).catch(() => {});
    ctx.setApp(await call("refresh"));
  };
  const on: string[] | null = rules.skills ?? null;
  return (
    <Group title="Rules for every chat" subtitle="One set of rules for every chat, every AI and every device." icon="☑">
      <Line title="Never ask" detail="AIs act without asking. Use only if you trust what you run them on.">
        <input type="checkbox" checked={!!rules.never_ask} onChange={(e) => save({ never_ask: e.target.checked })} />
      </Line>
      {!rules.never_ask ? (
        <Line title="New chats start in" detail="How much an AI may do without asking.">
          <select className="pill" value={rules.default_mode ?? "ask"} onChange={(e) => save({ default_mode: e.target.value })}>
            <option value="ask">Ask first</option><option value="edits">Auto-edit</option><option value="auto">Full auto</option>
          </select>
        </Line>
      ) : null}
      <Line title="Wolf Leader's tools in every chat" detail="Lets the AI search your projects and memories and add to them.">
        <input type="checkbox" checked={rules.hub_tools !== false} onChange={(e) => save({ hub_tools: e.target.checked })} />
      </Line>
      <Line title="Skills" detail={on === null ? `All ${skills.length} skills are offered to every chat.` : `${on.length} of ${skills.length} skills are offered.`}>
        <button className="btn" onClick={() => ctx.go({ page: "library", tab: "skills" })}>Manage in Library</button>
      </Line>
      <div className="stack">
        <b>Instructions every AI gets</b>
        <textarea className="field area" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="For example: keep answers short and plain." />
        <div className="row"><button className="btn primary" disabled={text === String(rules.rules ?? "")} onClick={() => save({ rules: text })}>Save</button></div>
      </div>
    </Group>
  );
}

function HubSettings({ ctx }: { ctx: Ctx }) {
  const locked = (ctx.app.locked ?? []).includes("hubURL");
  const [url, setUrl] = useState(ctx.app.config.hubURL);
  const [note, setNote] = useState("");
  const [people, setPeople] = useState<any[]>([]);
  const [mcpOK, setMcpOK] = useState<boolean | null>(null);
  const [exporting, setExporting] = useState(false);
  const loadPeople = () => hub.get("/api/access").then((d) => setPeople(d?.people ?? [])).catch(() => setPeople([]));
  useEffect(() => { loadPeople(); call("hub.mcpOK").then(setMcpOK).catch(() => setMcpOK(false)); }, [ctx.app.config.hubURL]);
  const save = async () => {
    const next = await call("config.set", { hubURL: url.trim() });
    ctx.setApp(next);
    setNote(next.hubOK ? "Connected." : "Saved, but the hub didn't answer at that address.");
    ctx.reload();
  };
  const test = async () => {
    setNote("Testing…");
    const [ok, mcp] = await Promise.all([call("hub.health").catch(() => false), call("hub.mcpOK").catch(() => false)]);
    setMcpOK(mcp);
    setNote(ok && mcp ? "The hub and its MCP server both answer." : ok ? "The hub answers, but its MCP server doesn't." : "The hub isn't answering.");
  };
  const say = (text: string, said: string) => { copy(text); setNote(said); };
  return (
    <>
      <Group title="Hub" subtitle={isWeb ? "This server saves to and reads from the hub beside it." : "Where this computer saves and reads memories."} icon="▣">
        <Line title="Hub address" detail={locked ? "Set by the server." : "For example http://127.0.0.1:6971, or the personal address you were given."}>
          {locked ? <code>{ctx.app.config.hubDisplay ?? ctx.app.config.hubURL}</code> : <>
            <input className="field mid" value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="btn primary" disabled={url.trim() === ctx.app.config.hubURL} onClick={save}>Save</button></>}
        </Line>
        <Line title="MCP address" detail="What AI tools connect to for Wolf Leader's tools.">
          <code>{ctx.app.config.mcpDisplay}</code>
        </Line>
        <Line title="Connection" detail={note || (ctx.app.hubOK ? "The hub is answering." : "The hub isn't answering.")}>
          <span className={`tag ${ctx.app.hubOK ? "good" : "bad"}`}>{ctx.app.hubOK ? "Hub online" : "Hub offline"}</span>
          {mcpOK !== null ? <span className={`tag ${mcpOK ? "good" : "bad"}`}>{mcpOK ? "MCP online" : "MCP offline"}</span> : null}
          <button className="btn" onClick={test}>Test</button>
        </Line>
      </Group>
      <Group title="Your data" subtitle="Everything the hub holds, in files you can open anywhere." icon="⇩">
        <Line title="Export everything" detail="One ZIP: every project, memory, chat, your profile and skills.">
          <button className="btn primary" disabled={exporting} onClick={async () => { setExporting(true); try { const r = await call("export.all"); setNote(isWeb ? "Downloading the export…" : `Saved ${r} to Downloads.`); } catch { setNote("Only the hub's admin can export."); } setExporting(false); }}>{exporting ? "Exporting…" : "Export"}</button>
        </Line>
      </Group>
      {people.length ? (
        <Group title="People" subtitle="Each person signs in with their own address and sees only their own projects." icon="☺">
          {people.map((p) => (
            <Line key={p.person} title={p.person} detail={p.admin ? "Admin: sees everything." : "Sees their own projects, and ones marked for everyone."}>
              <button className="btn" onClick={() => say(p.hub, `${p.person}'s hub address copied.`)}>Copy hub address</button>
              <button className="btn" onClick={() => say(p.mcp, `${p.person}'s MCP address copied.`)}>Copy MCP address</button>
              <button className="btn" onClick={async () => { try { await hub.send("POST", `/api/access/${encodeURIComponent(p.person)}/reset`); setNote(`${p.person} has a new key. Copy their addresses again.`); loadPeople(); } catch (e) { setNote(errorText(e)); } }}>New key</button>
            </Line>
          ))}
        </Group>
      ) : null}
    </>
  );
}

// --------------------------------------------------------------- AI tools
function Agents({ ctx }: { ctx: Ctx }) {
  const [status, setStatus] = useState<Record<string, any>>({});
  const [keys, setKeys] = useState<any[]>([]);
  const [term, setTerm] = useState<{ id: string; title: string; agentID: string } | null>(null);
  const check = () => {
    for (const a of ctx.app.agents) if (a.found) call("agents.status", a.id).then((s) => setStatus((old) => ({ ...old, [a.id]: s }))).catch(() => {});
  };
  useEffect(() => { check(); call("keys.get").then(setKeys).catch(() => {}); }, [ctx.app.agents.map((a) => `${a.id}${a.found}`).join()]);
  const start = async (kind: "install" | "signin", agentID: string) => {
    const t = await call("term.start", kind, agentID);
    setTerm({ ...t, agentID });
  };
  const rescan = async () => { ctx.setApp(await call("agents.scan")); check(); };
  return (
    <>
      <Group title="AI tools" subtitle={isWeb ? "These run on the server. Install and sign in to each once, here; every browser then uses them." : "Wolf Leader runs the AI tools installed on this computer. Each one keeps its own sign-in."} icon="✦">
        {ctx.app.agents.map((a) => {
          const s = status[a.id];
          return (
            <Line key={a.id} title={`${a.name} · ${a.company}`} detail={!a.found ? a.installHint : s ? s.detail : "Checking…"}>
              {!a.found ? <span className="tag soft">Not installed</span>
                : s?.signedIn === true ? <span className="tag good">Ready</span>
                : s?.signedIn === false ? <span className="tag warn">Sign-in needed</span>
                : <span className="tag soft">Installed</span>}
              {!a.found && a.canInstall ? <button className="btn" onClick={() => start("install", a.id)}>Install</button> : null}
              {a.found && a.canSignIn ? <button className={`btn ${s?.signedIn === false ? "primary" : ""}`} onClick={() => start("signin", a.id)}>{s?.signedIn ? "Sign in again" : "Sign in"}</button> : null}
            </Line>
          );
        })}
        <div className="row"><button className="btn" onClick={rescan}>Look again</button></div>
      </Group>
      {term ? <Terminal term={term} close={() => { setTerm(null); rescan(); }} /> : null}
      <Group title="API keys" subtitle={isWeb ? "Instead of signing in, give a tool a key. Kept on the server, readable only by Wolf Leader." : "Instead of signing in, give a tool a key. Kept on this computer."} icon="⚿">
        {keys.map((k) => <KeyRow key={k.name} k={k} saved={(next) => { setKeys(next); check(); }} />)}
      </Group>
    </>
  );
}

function KeyRow({ k, saved }: { k: any; saved: (keys: any[]) => void }) {
  const [value, setValue] = useState("");
  return (
    <Line title={k.label} detail={k.name}>
      {k.set ? <span className="tag good">Set</span> : null}
      <input className="field mid" type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} placeholder={k.set ? "Replace the key" : "Paste a key"} />
      <button className="btn" disabled={!value.trim()} onClick={async () => { saved(await call("keys.set", k.name, value)); setValue(""); }}>Save</button>
      {k.set ? <button className="btn" onClick={async () => saved(await call("keys.set", k.name, ""))}>Remove</button> : null}
    </Line>
  );
}

/** What to do on the sign-in page, per tool: some give a code to paste back, some show a code to enter there. */
const SIGN_IN_HINT: Record<string, string> = {
  claude: "Sign in on the page that opens. It then shows a code: copy it, paste it below and press Enter.",
  gemini: "Choose your Google account on the page that opens. It then shows a code: copy it, paste it below and press Enter.",
  codex: "Sign in on the page that opens and enter the code shown here. If ChatGPT says device codes are off, turn on \"device code login\" in ChatGPT › Settings › Security, or use an OpenAI API key below.",
  grok: "Sign in on the page that opens and confirm the code shown here.",
  cursor: "Sign in on the page that opens. This closes by itself once Cursor has the sign-in.",
};

/** Tools whose sign-in finishes on the page itself, with nothing to paste back. */
const APPROVE_ONLY = ["codex", "grok", "cursor"];

function Terminal({ term, close }: { term: { id: string; title: string; agentID?: string }; close: () => void }) {
  const [output, setOutput] = useState("");
  const [done, setDone] = useState<{ code: number | null; signedIn?: boolean } | null>(null);
  const [line, setLine] = useState("");
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const off = window.wolf.on("term", (p) => {
      if (p.id !== term.id) return;
      if (typeof p.output === "string") setOutput(p.output);
      if (p.done) setDone({ code: p.code ?? null, signedIn: !!p.signedIn });
    });
    call("term.get", term.id).then((p) => { if (p) { setOutput(p.output ?? ""); if (p.done) setDone({ code: p.code ?? null }); } }).catch(() => {});
    return off;
  }, [term.id]);
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [output]);
  useEffect(() => { if (done?.signedIn) { const t = setTimeout(close, 1800); return () => clearTimeout(t); } }, [done?.signedIn]);
  const signIn = term.title.startsWith("Signing in");
  const link = (output.match(/https?:\/\/[^\s"'<>)]+/g) ?? []).map((l) => l.replace(/[.,;]+$/, "")).pop();
  const code = signIn ? output.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4,6}\b/g)?.pop() : undefined;
  const send = () => { if (!line.trim()) return; call("term.input", term.id, line.trim()); setLine(""); };
  const ok = done && (done.signedIn || done.code === 0);
  return (
    <Sheet wide close={close}>
      <div className="row between"><h3>{term.title}</h3><button className="btn" onClick={close}>{done ? "Close" : "Hide"}</button></div>
      <p className="muted">{ok ? (done!.signedIn ? "Signed in. Chats with this tool are ready." : "Finished.")
        : done ? `It stopped (code ${done.code ?? "?"}). Read what it said below, then try again.`
        : signIn ? (SIGN_IN_HINT[term.agentID ?? ""] ?? "Follow what it asks below.") : "Installing on the server. This can take a minute."}</p>
      {signIn && !done ? (
        <div className="signin-steps">
          {link ? <a className="btn primary big" href={link} target="_blank" rel="noreferrer">Open the sign-in page ↗</a> : <span className="muted">Waiting for the sign-in link…</span>}
          {code ? <span className="signin-code">{code} <button className="btn" onClick={() => { navigator.clipboard?.writeText(code); setCopied(true); }}>{copied ? "Copied" : "Copy"}</button></span> : null}
        </div>
      ) : null}
      {signIn && !done && !APPROVE_ONLY.includes(term.agentID ?? "") ? (
        <div className="row">
          <input className="field grow mono" value={line} autoFocus onChange={(e) => setLine(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") send(); }} placeholder="Paste the code from the sign-in page and press Enter" />
          <button className="btn" disabled={!line.trim()} onClick={send}>Send</button>
        </div>
      ) : null}
      <details className="term-details" open={!signIn || (!!done && !ok)}>
        <summary>What it printed</summary>
        <pre className="terminal" ref={box}>{output || "Starting…"}</pre>
        {!done ? (
          <div className="row wrap">
            {([["↑", "\x1b[A"], ["↓", "\x1b[B"], ["Enter", "\r"], ["Esc", "\x1b"]] as [string, string][]).map(([label, key]) => (
              <button key={label} className="btn" title={`Press ${label}`} onClick={() => call("term.input", term.id, key, true)}>{label}</button>
            ))}
            <button className="btn" onClick={() => call("term.stop", term.id)}>Stop</button>
          </div>
        ) : null}
      </details>
    </Sheet>
  );
}

function SidebarSettings() {
  const [loose, setLoose] = useLocal("wl.sidebar.showLoose", true);
  const [note, setNote] = useState("");
  return (
    <Group title="Sidebar" subtitle="What the list on the left shows." icon="☰">
      <Line title="Loose chats" detail="Chats that aren't in a project, under the projects.">
        <input type="checkbox" checked={loose} onChange={(e) => setLoose(e.target.checked)} />
      </Line>
      <Line title="Project order" detail={note || "Back to most recently used first."}>
        <button className="btn" onClick={() => { localStorage.removeItem("wl.sidebar.projectOrder"); localStorage.removeItem("wl.sidebar.projectOrderSavedAt"); window.dispatchEvent(new Event("wl-order")); setNote("Reset. Most recently used is on top."); }}>Reset the order</button>
      </Line>
    </Group>
  );
}

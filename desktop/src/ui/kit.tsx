// Shared pieces every screen uses: the door to the core, small text helpers, Markdown, and the
// card and row the pages are built from.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

declare global {
  interface Window {
    wolf: {
      host?: "desktop" | "web";
      call: (name: string, ...args: any[]) => Promise<any>;
      on: (channel: string, listener: (payload: any) => void) => () => void;
      upload?: (files: File[]) => Promise<string[]>;
      fileURL?: (path: string) => string;
    };
    __nav?: (route: string) => void;
  }
}
export const call = window.wolf.call;
export const APPLE = 978307200;
/** Served from a server to a browser (the AI tools run on the server, not this computer). */
export const isWeb = window.wolf.host === "web";
export const hub = {
  get: (path: string) => call("hub.get", path),
  send: (method: string, path: string, body?: any) => call("hub.request", method, path, body),
};
export const enc = encodeURIComponent;
export const upload = (files: File[]): Promise<string[]> => (window.wolf.upload ? window.wolf.upload(files) : Promise.resolve([]));
export const fileURL = (p: string) => (window.wolf.fileURL ? window.wolf.fileURL(p) : "file://" + p);
export const isImagePath = (p: string) => /\.(png|jpe?g|gif|webp)$/i.test(p);
export const errorText = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method 'wolf': Error: /, "");

/** useState kept in this browser (or app) between visits. */
export function useLocal<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : JSON.parse(raw);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    const sync = (e: Event) => {
      if ((e as CustomEvent).detail !== key) return;
      try { setValue(JSON.parse(localStorage.getItem(key) ?? "null") ?? initial); } catch {}
    };
    window.addEventListener("wl-local", sync);
    return () => window.removeEventListener("wl-local", sync);
  }, [key]);
  const set = (v: T | ((old: T) => T)) => setValue((old) => {
    const next = typeof v === "function" ? (v as (o: T) => T)(old) : v;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    setTimeout(() => window.dispatchEvent(new CustomEvent("wl-local", { detail: key })));
    return next;
  });
  return [value, set];
}

export const copy = (text: string) => navigator.clipboard?.writeText(text).catch(() => {});

/** A small menu that opens under its button: [label, action] rows, null for a divider. */
export function Menu({ label, title, items, className }: { label: ReactNode; title?: string; items: ([ReactNode, () => void, boolean?] | null)[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <span className="menu-wrap" ref={box} onClick={(e) => e.stopPropagation()}>
      <button className={className ?? "pill"} title={title} onClick={() => setOpen(!open)}>{label}</button>
      {open ? (
        <div className="menu">
          {items.map((item, i) => item === null ? <div key={i} className="menu-sep" /> : (
            <div key={i} className={`menu-item ${item[2] ? "off" : ""}`} onClick={() => { if (item[2]) return; setOpen(false); item[1](); }}>{item[0]}</div>
          ))}
        </div>
      ) : null}
    </span>
  );
}

export function Sheet({ close, wide, form, children }: { close: () => void; wide?: boolean; form?: boolean; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="sheet" onMouseDown={close}>
      <div className={`sheet-body ${wide ? "wide" : ""} ${form ? "form" : ""}`} onMouseDown={(e) => e.stopPropagation()}>{children}</div>
    </div>
  );
}

/** "Show 10 more" for long lists. */
export function useMore(total: number, first: number, step = 10) {
  const [shown, setShown] = useState(first);
  const more = total > shown ? (
    <div className="row"><span className="link small" onClick={() => setShown(shown + step)}>Show {Math.min(step, total - shown)} more</span>
      {shown > first ? <span className="link small" onClick={() => setShown(first)}>Show less</span> : null}</div>
  ) : shown > first ? <span className="link small" onClick={() => setShown(first)}>Show less</span> : null;
  return { shown, more };
}


export const oneLine = (s: any, n = 80) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
};
export function when(apple?: number | null): string {
  if (!apple) return "";
  const d = new Date((apple + APPLE) * 1000);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], { month: "short", day: "numeric", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}
export const whenISO = (iso?: string | number | null) => {
  if (!iso) return "";
  if (typeof iso === "number") return when((iso > 1e11 ? iso / 1000 : iso) - APPLE);
  const s = String(iso);
  const t = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z");
  return Number.isNaN(t) ? "" : when(t / 1000 - APPLE);
};
export const isOpen = (p: any) => !["done", "archived"].includes(p.status);

/** A small, safe Markdown: headings, lists, code, bold, links. Enough to read an AI's reply. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s)]+)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let n = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index));
    const k = `${key}-${n++}`;
    if (match[1]) out.push(<code key={k}>{match[1].slice(1, -1)}</code>);
    else if (match[2]) out.push(<b key={k}>{match[2].slice(2, -2)}</b>);
    else if (match[3]) out.push(<a key={k} href={match[4]} target="_blank" rel="noreferrer">{match[3].slice(1, match[3].indexOf("]"))}</a>);
    else out.push(<a key={k} href={match[5]} target="_blank" rel="noreferrer">{match[5]}</a>);
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
export function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const nodes: ReactNode[] = [];
    const parts = String(text ?? "").split(/```/);
    parts.forEach((part, i) => {
      if (i % 2) {
        nodes.push(<pre key={`c${i}`}><code>{part.replace(/^[a-zA-Z0-9_+-]*\n/, "")}</code></pre>);
        return;
      }
      let list: ReactNode[] = [];
      const flush = () => {
        if (list.length) nodes.push(<ul key={`u${i}-${nodes.length}`}>{list}</ul>);
        list = [];
      };
      part.split("\n").forEach((line, j) => {
        const key = `${i}-${j}`;
        const heading = line.match(/^(#{1,4})\s+(.*)$/);
        const bullet = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
        if (bullet) list.push(<li key={key}>{inline(bullet[1], key)}</li>);
        else {
          flush();
          if (heading) nodes.push(<div key={key} className={`md-h md-h${heading[1].length}`}>{inline(heading[2], key)}</div>);
          else if (line.trim()) nodes.push(<p key={key}>{inline(line, key)}</p>);
        }
      });
      flush();
    });
    return nodes;
  }, [text]);
  return <div className="md">{blocks}</div>;
}


export function Group({ title, subtitle, icon, fold, startOpen, children }: { title: string; subtitle?: string; icon?: string; fold?: string; startOpen?: boolean; children: ReactNode }) {
  const key = fold ? `fold.${fold}` : null;
  const [open, setOpen] = useState(() => (key ? (localStorage.getItem(key) ?? (startOpen ? "1" : "0")) === "1" : true));
  const toggle = () => { if (!key) return; localStorage.setItem(key, open ? "0" : "1"); setOpen(!open); };
  return (
    <section className="group">
      <div className={`group-head ${key ? "click" : ""}`} onClick={toggle}>
        {icon ? <span className="badge">{icon}</span> : null}
        <div className="grow min0"><div className="group-title">{title}</div>{subtitle ? <div className="sub">{subtitle}</div> : null}</div>
        {key ? <span className="caret">{open ? "▾" : "▸"}</span> : null}
      </div>
      {open ? <div className="group-body">{children}</div> : null}
    </section>
  );
}

export function Line({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <div className="row line"><div className="grow min0"><b>{title}</b>{detail ? <div className="sub">{detail}</div> : null}</div>{children}</div>;
}

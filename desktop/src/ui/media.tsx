// Talking and showing, as on the Mac: dictate into a chat, hear replies read aloud, and give
// the AI a picture of your screen. In a browser these use its own speech and screen-sharing.
import { useEffect, useState } from "react";
import { upload, useLocal } from "./kit";

// ------------------------------------------------------------- dictation
const Recognition: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
export const canDictate = !!Recognition;
let active: { id: string; stop: () => void } | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());

/** The mic button: one box listens at a time; what you say is added to its draft. */
export function MicButton({ id, onText, disabled }: { id: string; onText: (text: string) => void; disabled?: boolean }) {
  const [, tick] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  if (!canDictate) return null;
  const listening = active?.id === id;
  const toggle = () => {
    if (listening) { active?.stop(); return; }
    active?.stop();
    setError("");
    const rec = new Recognition();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = navigator.language || "en-US";
    rec.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) onText(e.results[i][0].transcript.trim());
    };
    rec.onerror = (e: any) => setError(e.error === "not-allowed" ? "Allow the microphone for this site to talk to type." : "");
    rec.onend = () => { if (active?.id === id) { active = null; changed(); } };
    active = { id, stop: () => { try { rec.stop(); } catch {} active = null; changed(); } };
    try { rec.start(); } catch { active = null; }
    changed();
  };
  return (
    <button className={`icon ${listening ? "live" : ""}`} disabled={disabled} onClick={toggle} title={error || (listening ? "Stop listening" : "Talk to type")}>{listening ? "◉" : "🎙"}</button>
  );
}

// ------------------------------------------------------------ read aloud
export function useReadAloud(): [boolean, (on: boolean) => void] {
  return useLocal("wl.voice.readAloud", false);
}
export const canSpeak = typeof window.speechSynthesis !== "undefined";

/** Plain words to say: no code, tables or link addresses. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " (code) ")
    .replace(/^\|.*\|$/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/[*_#>`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function bestVoice(): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices();
  const lang = (navigator.language || "en").slice(0, 2);
  const mine = voices.filter((v) => v.lang.startsWith(lang));
  return mine.find((v) => /premium|enhanced|natural|neural/i.test(v.name)) ?? mine.find((v) => v.localService) ?? mine[0];
}

export function speak(text: string): void {
  if (!canSpeak) return;
  speechSynthesis.cancel();
  const words = speakable(text);
  if (!words) return;
  const utterance = new SpeechSynthesisUtterance(words.slice(0, 6000));
  const voice = bestVoice();
  if (voice) utterance.voice = voice;
  speechSynthesis.speak(utterance);
}
export const stopSpeaking = () => canSpeak && speechSynthesis.cancel();

export function ReadAloudButton() {
  const [on, setOn] = useReadAloud();
  if (!canSpeak) return null;
  return <button className={`icon ${on ? "live" : ""}`} onClick={() => { if (on) stopSpeaking(); setOn(!on); }} title={on ? "Replies are read aloud. Click to stop." : "Read replies aloud"}>{on ? "🔊" : "🔈"}</button>;
}

// --------------------------------------------------------------- screen
let shared: MediaStream | null = null;
const shareListeners = new Set<() => void>();
const shareChanged = () => shareListeners.forEach((fn) => fn());
export const canShareScreen = !!navigator.mediaDevices?.getDisplayMedia;

async function ask(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: 2560 } } as any, audio: false });
  stream.getVideoTracks()[0]?.addEventListener("ended", () => { if (shared === stream) { shared = null; shareChanged(); } });
  return stream;
}

async function frame(stream: MediaStream): Promise<File> {
  const video = document.createElement("video");
  video.srcObject = stream;
  video.muted = true;
  await video.play();
  await new Promise((r) => setTimeout(r, 250));
  const scale = Math.min(1, 2560 / (video.videoWidth || 2560));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round((video.videoWidth || 1280) * scale);
  canvas.height = Math.round((video.videoHeight || 800) * scale);
  canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
  video.pause();
  const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.85));
  return new File([blob], `screen-${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`, { type: "image/jpeg" });
}

/** One picture of a screen, window or tab the person picks. */
export async function captureOnce(): Promise<string[]> {
  const stream = shared ?? (await ask());
  try {
    return await upload([await frame(stream)]);
  } finally {
    if (stream !== shared) stream.getTracks().forEach((t) => t.stop());
  }
}

/** While "share with every message" is on: a fresh picture for this message. */
export async function sharedFrame(): Promise<string[]> {
  return shared ? upload([await frame(shared)]) : [];
}
export const isSharing = () => !!shared;

export function ScreenButton({ onFiles, disabled }: { onFiles: (paths: string[]) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    shareListeners.add(fn);
    return () => { shareListeners.delete(fn); };
  }, []);
  if (!canShareScreen) return null;
  const run = async (what: "once" | "share" | "stop") => {
    setOpen(false);
    setError("");
    try {
      if (what === "stop") {
        shared?.getTracks().forEach((t) => t.stop());
        shared = null;
      } else if (what === "share") {
        shared = await ask();
      } else {
        onFiles(await captureOnce());
      }
      shareChanged();
    } catch (e: any) {
      if (e?.name !== "NotAllowedError") setError("Couldn't see the screen. Allow screen sharing for this site.");
    }
  };
  return (
    <span className="menu-wrap">
      <button className={`icon ${shared ? "live" : ""}`} disabled={disabled} title={error || (shared ? "Sharing your screen with every message" : "Show the AI your screen")} onClick={() => setOpen(!open)}>🖥</button>
      {open ? (
        <div className="menu up" onMouseLeave={() => setOpen(false)}>
          <div className="menu-item" onClick={() => run("once")}>Add a picture of my screen</div>
          {shared ? <div className="menu-item" onClick={() => run("stop")}>Stop sharing my screen</div>
            : <div className="menu-item" onClick={() => run("share")}>Share my screen with every message</div>}
        </div>
      ) : null}
    </span>
  );
}

"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { btnDanger, btnGhost, btnPrimary, btnSuccess, card, input } from "../../ui";

type Seg = {
  id: number;
  position: number;
  speakers: string[];
  text: string;
  charCount: number;
  status: string;
  error: string | null;
  hasAudio: boolean;
  stale: boolean;
};

const badge: Record<string, { cls: string; label: string }> = {
  pending: { cls: "bg-slate-800 text-slate-300", label: "⏳ Waiting" },
  generating: { cls: "bg-sky-900 text-sky-200 animate-pulse", label: "🎙 Generating…" },
  done: { cls: "bg-emerald-900/70 text-emerald-200", label: "✔ Ready" },
  failed: { cls: "bg-red-900/70 text-red-200", label: "✖ Failed" },
};

export default function StoryRunner({
  storyId,
  title: initialTitle,
  script: initialScript,
  maxChars,
  initial,
  cast,
  delaySeconds,
}: {
  storyId: number;
  title: string;
  script: string;
  maxChars: number;
  initial: Seg[];
  cast: { name: string; voice: string }[];
  delaySeconds: number;
}) {
  const router = useRouter();
  const [segs, setSegs] = useState<Seg[]>(initial);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(initialTitle);
  const [script, setScript] = useState(initialScript);
  const [saving, setSaving] = useState(false);
  const cancel = useRef(false);

  const update = (id: number, change: Partial<Seg>) => setSegs((s) => s.map((x) => (x.id === id ? { ...x, ...change } : x)));

  /** Returns true when the whole queue must stop (e.g. the API key was rejected). */
  async function generateOne(seg: Seg): Promise<boolean> {
    update(seg.id, { status: "generating", error: null });
    try {
      const res = await fetch(`/api/segments/${seg.id}/generate`, { method: "POST" });
      const json = await res.json();
      const ok = json.status === "done";
      update(seg.id, { status: ok ? "done" : seg.hasAudio ? "done" : "failed", error: json.error ?? null, hasAudio: ok || seg.hasAudio, stale: false });
      if (ok) setVersion((v) => v + 1);
      if (json.fatal) {
        setMessage(json.error);
        return true;
      }
    } catch (e) {
      update(seg.id, { status: "failed", error: e instanceof Error ? e.message : "Network error" });
    }
    return false;
  }

  // Sequential queue: strictly one Gemini request at a time, in script order.
  async function runQueue(only?: Seg[]) {
    cancel.current = false;
    setMessage(null);
    setRunning(true);
    const targets = only ?? segs.filter((s) => s.status !== "done");
    for (let i = 0; i < targets.length; i++) {
      if (cancel.current) break;
      if (await generateOne(targets[i])) break;
      if (i < targets.length - 1 && delaySeconds > 0) await new Promise((r) => setTimeout(r, delaySeconds * 1000));
    }
    setRunning(false);
    if (cancel.current) setMessage("Stopped. Finished parts are saved – press Generate to continue.");
  }

  async function remove() {
    if (!confirm("Delete this story and its audio? This cannot be undone.")) return;
    await fetch(`/api/stories/${storyId}`, { method: "DELETE" });
    router.push("/");
    router.refresh();
  }

  async function saveScript() {
    setSaving(true);
    setMessage(null);
    const res = await fetch(`/api/stories/${storyId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, script, maxChars }),
    });
    const json = await res.json();
    setSaving(false);
    if (!res.ok) {
      setMessage(json.error ?? "Could not save.");
      return;
    }
    setEditing(false);
    router.refresh(); // the page is re-keyed, so the new parts load; unchanged parts keep their audio
  }

  const done = segs.filter((s) => s.status === "done").length;
  const failed = segs.filter((s) => s.status === "failed").length;
  const pct = segs.length ? Math.round((done / segs.length) * 100) : 0;
  const allDone = segs.length > 0 && done === segs.length;

  return (
    <div className="mt-3 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{initialTitle}</h1>
          <p className="mt-1 text-sm text-slate-400">
            {allDone ? "✅ All parts are ready – download your story." : done > 0 ? `⏳ ${done} of ${segs.length} parts are ready.` : "🎭 Check the voices, then press Generate audio."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setEditing((e) => !e)} disabled={running} className={btnGhost}>✏️ {editing ? "Close editor" : "Edit script"}</button>
          <button onClick={remove} disabled={running} className={btnDanger}>🗑 Delete</button>
        </div>
      </div>

      <div className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center gap-2">
          {!running ? (
            <button onClick={() => runQueue()} disabled={segs.length === 0 || allDone} className={btnPrimary}>
              ▶ {done > 0 && !allDone ? "Generate remaining" : "Generate audio"}
            </button>
          ) : (
            <button onClick={() => { cancel.current = true; setMessage("Stopping after the current request…"); }} className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400">
              ■ Stop after current
            </button>
          )}
          {done > 0 && (
            <a href={`/api/stories/${storyId}/audio`} className={btnSuccess}>⬇ Download WAV</a>
          )}
          {failed > 0 && !running && (
            <button onClick={() => runQueue(segs.filter((s) => s.status === "failed"))} className={btnGhost}>↻ Retry failed ({failed})</button>
          )}
        </div>

        <div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-slate-400">{done}/{segs.length} parts generated{failed ? ` · ${failed} failed` : ""}</p>
        </div>

        {done > 0 && (
          <div>
            <p className="mb-1 text-xs text-slate-400">🎧 Listen to the whole story</p>
            <audio key={version} controls preload="none" className="w-full" src={`/api/stories/${storyId}/audio?inline=1&v=${version}`} />
          </div>
        )}

        {message && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{message}</p>}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Cast:</span>
          {cast.map((c) => (
            <Link key={c.name} href="/characters" className="rounded-full bg-indigo-500/15 px-3 py-1 text-indigo-200 hover:bg-indigo-500/25" title="Change this voice">
              🎭 {c.name} · {c.voice}
            </Link>
          ))}
        </div>
      </div>

      {editing && (
        <div className={`${card} space-y-3`}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} className={input} maxLength={200} />
          <textarea value={script} onChange={(e) => setScript(e.target.value)} rows={14} spellCheck={false} className={`${input} font-mono leading-relaxed`} />
          <p className="text-xs text-slate-400">Parts you did not change keep their audio – only edited passages are generated again.</p>
          <button onClick={saveScript} disabled={saving || !script.trim()} className={btnPrimary}>{saving ? "Saving…" : "Save changes"}</button>
        </div>
      )}

      <ol className="space-y-3">
        {segs.map((s) => {
          const b = badge[s.status] ?? badge.pending;
          return (
            <li key={s.id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-300">#{s.position + 1}</span>
                <span className="text-indigo-300">{s.speakers.join(" + ")}</span>
                <span className="text-slate-500">{s.charCount} chars</span>
                <span className={`rounded-full px-2.5 py-0.5 ${b.cls}`}>{b.label}</span>
                {s.stale && <span className="rounded-full bg-amber-900/60 px-2.5 py-0.5 text-amber-200">voice changed</span>}
                {!running && s.status !== "generating" && (
                  <button onClick={() => runQueue([s])} className="ml-auto text-slate-400 underline hover:text-white">
                    {s.status === "done" ? "↻ regenerate" : "generate this part"}
                  </button>
                )}
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-300">{s.text}</p>
              {s.hasAudio && !s.stale && (
                <audio key={`${s.id}-${version}`} controls preload="none" className="mt-3 h-9 w-full" src={`/api/segments/${s.id}/audio?v=${version}`} />
              )}
              {s.error && <p className="mt-2 rounded bg-red-950/50 p-2 text-xs text-red-300">{s.error}</p>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

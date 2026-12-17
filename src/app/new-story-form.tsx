"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { analyzeScript, formatDuration, parseScript, uniqueSpeakers } from "@/lib/parser";
import { groupLines } from "@/lib/grouping";
import { SAMPLE_BN, SAMPLE_EN } from "./samples";
import { btnGhost, btnPrimary, card, input } from "./ui";

export default function NewStoryForm() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [script, setScript] = useState("");
  const [maxChars, setMaxChars] = useState(1500);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const preview = useMemo(() => {
    const lines = parseScript(script);
    return { stats: analyzeScript(lines), speakers: uniqueSpeakers(lines), groups: groupLines(lines, { maxChars, maxSpeakers: 2 }) };
  }, [script, maxChars]);

  async function loadFile(file: File | undefined) {
    if (!file) return;
    setScript(await file.text());
    if (!title) setTitle(file.name.replace(/\.[^.]+$/, ""));
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, script, maxChars }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to create story");
      router.push(`/stories/${json.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create story");
      setBusy(false);
    }
  }

  return (
    <div className={`${card} space-y-4`}>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Story title" className={input} maxLength={200} />

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" className={btnGhost} onClick={() => fileRef.current?.click()}>📂 Open .txt file</button>
        <button type="button" className={btnGhost} onClick={() => { setScript(SAMPLE_EN); if (!title) setTitle("The Lighthouse"); }}>✨ English sample</button>
        <button type="button" className={btnGhost} onClick={() => { setScript(SAMPLE_BN); if (!title) setTitle("বাতিঘর"); }}>✨ বাংলা নমুনা</button>
        <input ref={fileRef} type="file" accept=".txt,.md,text/plain" className="hidden" onChange={(e) => loadFile(e.target.files?.[0])} />
      </div>

      <div className="relative">
        <textarea
          value={script}
          onChange={(e) => setScript(e.target.value)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); loadFile(e.dataTransfer.files?.[0]); }}
          rows={14}
          spellCheck={false}
          placeholder={"Write your story here (or drop a .txt file)…\n\nMara (nervously): Did you hear that?\nTobias: It's only the wind.\nThe storm grew louder.\n\nName: dialogue  ·  Name (how): dialogue  ·  plain line = Narrator"}
          className={`${input} font-mono leading-relaxed`}
        />
      </div>

      {script.trim() && (
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-sm">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-slate-300">
            <span>{preview.stats.lines} lines</span>
            <span>{preview.stats.words} words</span>
            <span>≈ {formatDuration(preview.stats.seconds)} of audio</span>
            <span><strong className="text-indigo-300">{preview.groups.length}</strong> Gemini request(s)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {preview.speakers.map((s) => (
              <span key={s} className="rounded-full bg-indigo-500/15 px-3 py-1 text-xs text-indigo-200">🎭 {s}</span>
            ))}
          </div>
          <details>
            <summary className="cursor-pointer text-xs text-slate-400">Show how the script is split into requests</summary>
            <div className="mt-2 max-h-52 space-y-1.5 overflow-auto text-xs">
              {preview.groups.map((g) => (
                <div key={g.position}>
                  <span className="mr-2 rounded bg-slate-800 px-2 py-0.5 text-sky-300">#{g.position + 1} · {g.speakers.join(" + ")} · {g.charCount} chars</span>
                  <span className="text-slate-400">{g.text.slice(0, 90)}{g.text.length > 90 ? "…" : ""}</span>
                </div>
              ))}
            </div>
          </details>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-xs text-slate-400" title="Smart Grouping merges lines into requests of up to this size">
          Max characters per request
          <input type="number" min={200} max={4000} step={100} value={maxChars} onChange={(e) => setMaxChars(Number(e.target.value))} className={`${input} !w-24 !py-1`} />
        </label>
        <button onClick={submit} disabled={busy || !script.trim()} className={btnPrimary}>
          {busy ? "Creating…" : "Create story →"}
        </button>
      </div>
      {error && <p className="rounded-lg bg-red-950/60 p-3 text-sm text-red-300">{error}</p>}
    </div>
  );
}

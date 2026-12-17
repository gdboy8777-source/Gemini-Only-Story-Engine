"use client";

/** Quality Control: automated checks, review flags, pronunciation, usage. */

import { useState } from "react";
import { Badge, btn, EmptyState, Err, input, Ok, Panel } from "../ui";

type Props = {
  state: any;
  refresh: () => Promise<void>;
  run: (fn: () => Promise<Response>, msg?: string) => Promise<any>;
  busy: boolean;
};

export default function QcPane({ state, refresh, run, busy }: Props) {
  const [report, setReport] = useState<any>(null);
  const [usage, setUsage] = useState<any>(null);
  const [pattern, setPattern] = useState("");
  const [replacement, setReplacement] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  const runQc = async () => {
    const res = await fetch(`/api/stories/${state.story.id}/validate`, { method: "POST" });
    setReport(await res.json());
  };

  const loadUsage = async () => {
    const res = await fetch(`/api/usage?storyId=${state.story.id}`);
    setUsage(await res.json());
  };

  const addPron = async () => {
    setLocalError(null);
    const res = await fetch("/api/pronunciations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pattern, replacement, storyId: state.story.id }),
    });
    const json = await res.json();
    if (!res.ok) setLocalError(json.error ?? "Failed");
    else {
      setLocalNotice("Pronunciation entry added. Original script text is never modified.");
      setPattern("");
      setReplacement("");
      await refresh();
    }
  };

  const delPron = async (id: number) => {
    await fetch("/api/pronunciations", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    await refresh();
  };

  return (
    <div className="space-y-6">
      <Panel
        title="Automated audio QC"
        hint="A successful API request is NOT treated as a perfect clip. Checks: file validity, codec, sample rate, duration expectations (labelled estimates), clipping, empty/excessive silence."
      >
        <button onClick={runQc} disabled={busy || state.clips.length === 0} className={btn.primary}>
          Run QC report
        </button>
        {state.clips.length === 0 && (
          <p className="mt-2 text-xs text-slate-500">No clips to check yet — segment the reels first.</p>
        )}
        {report && (
          <div className="mt-4 space-y-2">
            <p className="text-sm text-slate-300">
              {report.summary.total} clip(s) · {report.summary.passing} passing · {report.summary.failing} failing ·{" "}
              {report.summary.unreviewed} unreviewed
            </p>
            {report.clips.map((c: any) => (
              <div
                key={c.dialogueId}
                className={`rounded-lg border p-3 text-sm ${c.ok ? "border-slate-800 bg-slate-900" : "border-red-900 bg-red-950/30"}`}
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-sky-300">{c.dialogueId}</span>
                  <strong>{c.speaker}</strong>
                  <Badge status={c.alignmentStatus} />
                  <span className="text-slate-500">{c.durationMs} ms</span>
                  {c.reviewFlag ? <Badge status={c.reviewFlag} /> : <Badge status="needs_review" />}
                </div>
                {c.issues.map((i: any, idx: number) => (
                  <p key={idx} className={`mt-1 text-xs ${i.severity === "error" ? "text-red-300" : "text-amber-300"}`}>
                    {i.code}: {i.message}
                  </p>
                ))}
                <p className="mt-1 text-[10px] text-slate-600">{c.estimates.note}</p>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title="Pronunciation dictionary"
        hint="Corrections (English words in Bengali speech, abbreviations, regional names) apply only to the TTS text — the original script is preserved and exportable."
      >
        <Err error={localError} />
        <Ok msg={localNotice} />
        <div className="flex flex-wrap gap-2">
          <input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="Written form (e.g. Google HQ)" className={`${input} w-64`} />
          <input value={replacement} onChange={(e) => setReplacement(e.target.value)} placeholder="Spoken form (e.g. গুগল এইচকিউ)" className={`${input} w-64`} />
          <button onClick={addPron} className={btn.primary}>
            Add entry
          </button>
        </div>
        <div className="mt-3 space-y-1">
          {state.pronunciations.map((p: any) => (
            <div key={p.id} className="flex items-center gap-3 rounded border border-slate-800 bg-slate-900 px-3 py-2 text-sm">
              <span className="font-mono text-slate-300">{p.pattern}</span>
              <span className="text-slate-500">→</span>
              <span className="font-mono text-sky-300">{p.replacement}</span>
              {p.isRegex && <span className="text-xs text-slate-500">regex</span>}
              {p.storyId === null && <span className="text-xs text-slate-500">global</span>}
              <button onClick={() => delPron(p.id)} className="ml-auto text-xs text-red-400 underline">
                delete
              </button>
            </div>
          ))}
          {state.pronunciations.length === 0 && <p className="text-sm text-slate-500">No pronunciation entries yet.</p>}
        </div>
      </Panel>

      <Panel title="Usage dashboard" hint="Recorded facts only: requests, cache hits, generated audio. Remaining free quota is NOT exposed by the provider, so it is never estimated or claimed here.">
        <button onClick={loadUsage} className={btn.primary}>
          Load usage
        </button>
        {usage && (
          <div className="mt-3 space-y-2 text-sm">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-800 bg-slate-900 p-3">
                <div className="text-xs text-slate-500">Requests</div>
                <div className="text-xl">{usage.totals.total}</div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900 p-3">
                <div className="text-xs text-slate-500">Succeeded / failed</div>
                <div className="text-xl">
                  {usage.totals.ok} / {usage.totals.failed}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900 p-3">
                <div className="text-xs text-slate-500">Cache hits (saved requests)</div>
                <div className="text-xl">{usage.totals.cacheHits}</div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900 p-3">
                <div className="text-xs text-slate-500">Generated audio (min)</div>
                <div className="text-xl">{usage.totals.generatedAudioMinutes}</div>
              </div>
            </div>
            <p className="text-xs text-slate-500">{usage.note}</p>
            <div className="space-y-1">
              {usage.recent.map((u: any) => (
                <div key={u.id} className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs">
                  <Badge status={u.status === "ok" ? "completed" : u.status === "cache_hit" ? "verified" : "failed"} />
                  <span className="text-slate-500">{u.model}</span>
                  <span className="text-slate-500">{u.promptChars} chars</span>
                  <span className="text-slate-500">{u.outputMs ? `${Math.round(u.outputMs / 100) / 10}s audio` : "—"}</span>
                  <span className="font-mono text-slate-600">{(u.requestHash ?? "").slice(0, 10)}</span>
                  {u.error && <span className="text-red-400">{u.error}</span>}
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

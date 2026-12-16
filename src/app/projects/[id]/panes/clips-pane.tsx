"use client";

/** Alignment & Clips: listen, review, manual boundary correction, targeted regen. */

import { useState } from "react";
import { Badge, btn, EmptyState, Err, input, Ok, Panel } from "../ui";

type Props = {
  state: any;
  refresh: () => Promise<void>;
  run: (fn: () => Promise<Response>, msg?: string) => Promise<any>;
  busy: boolean;
};

const REVIEW_OPTIONS = [
  ["approved", "Approved"],
  ["needs_correction", "Needs correction"],
  ["wrong_pronunciation", "Wrong pronunciation"],
  ["wrong_emotion", "Wrong emotion"],
  ["wrong_voice", "Wrong voice"],
  ["cut_off_word", "Cut-off word"],
  ["unnatural_pause", "Unnatural pause"],
  ["other", "Other problem"],
];

export default function ClipsPane({ state, refresh, run, busy }: Props) {
  const [edit, setEdit] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  const clipFor = (dialogueId: string) => state.clips.find((c: any) => c.dialogueId === dialogueId);

  const saveMeta = (dialogueId: string, body: Record<string, unknown>) =>
    run(
      () =>
        fetch(`/api/stories/${state.story.id}/clips/${encodeURIComponent(dialogueId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      "Saved.",
    );

  const saveTrim = async (dialogueId: string, body: Record<string, unknown>) => {
    setLocalError(null);
    const res = await fetch(`/api/stories/${state.story.id}/clips/${encodeURIComponent(dialogueId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) setLocalError(json.error ?? "Failed");
    else {
      setLocalNotice("Saved as a new clip version — the previous version is preserved.");
      await refresh();
    }
  };

  const regenerate = async (dialogueId: string) => {
    if (!confirm(`Regenerate ${dialogueId} with its locked voice profile?\n\nThe targeted replacement is cheaper but may have a slight acoustic mismatch with neighbouring clips. For seamless consistency, use “Rebuild reel plans” + regenerate the whole character reel instead.`)) {
      return;
    }
    setLocalError(null);
    setLocalNotice(null);
    const res = await fetch(`/api/stories/${state.story.id}/clips/${encodeURIComponent(dialogueId)}/regenerate`, {
      method: "POST",
    });
    const json = await res.json();
    if (json.status !== "completed") setLocalError(json.error ?? "Regeneration failed");
    else setLocalNotice(`${dialogueId} regenerated as clip v${json.clipVersion}. ${json.tradeOff ?? ""}`);
    await refresh();
  };

  return (
    <div className="space-y-6">
      <Panel
        title="Dialogue clips & alignment"
        hint="Boundaries come from audio evidence (silence/VAD), never from character-count timing. “estimated” boundaries are flagged and must be reviewed before final export. Manual edits create new versions — originals are preserved."
      >
        <Err error={localError} />
        <Ok msg={localNotice} />
        {state.clips.length === 0 ? (
          <EmptyState title="No clips yet" body="Run alignment & segmentation in the Master Reels step first." />
        ) : (
          <div className="space-y-2">
            {state.dialogues.map((d: any) => {
              const clip = clipFor(d.dialogueId);
              return (
                <div key={d.id} className="rounded-lg border border-slate-800 bg-slate-900 p-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-sky-300">{d.dialogueId}</span>
                    <strong className="text-slate-200">{d.speakerName}</strong>
                    {clip ? (
                      <>
                        <Badge status={clip.alignmentStatus} />
                        <span className="text-slate-500">
                          {clip.startMs}–{clip.endMs} ms · conf {(clip.confidence ?? 0).toFixed(2)} · {clip.method}
                        </span>
                        <span className="text-slate-600">v{clip.version}</span>
                        {clip.reviewFlag && <Badge status={clip.reviewFlag} />}
                      </>
                    ) : (
                      <Badge status="not_started" />
                    )}
                    <button onClick={() => setEdit(edit === d.dialogueId ? null : d.dialogueId)} className="text-slate-400 underline hover:text-white">
                      {edit === d.dialogueId ? "close" : "correct"}
                    </button>
                    <button
                      onClick={() => regenerate(d.dialogueId)}
                      disabled={busy}
                      className="text-slate-400 underline hover:text-white"
                    >
                      regenerate
                    </button>
                  </div>
                  <p className="mt-1 text-sm text-slate-300">{d.text}</p>
                  {clip?.audioFile && (
                    <audio controls preload="none" className="mt-2 h-9 w-full" src={`/api/stories/${state.story.id}/clips/${encodeURIComponent(d.dialogueId)}/audio?v=${clip.version}`} />
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label className="text-xs text-slate-400">
                      Review
                      <select
                        value={clip?.reviewFlag ?? ""}
                        className={`${input} ml-2`}
                        onChange={(e) => saveMeta(d.dialogueId, { reviewFlag: e.target.value })}
                      >
                        <option value="">— unreviewed —</option>
                        {REVIEW_OPTIONS.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {edit === d.dialogueId && clip && (
                    <div className="mt-3 grid gap-2 rounded border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-4">
                      <label className="text-xs text-slate-400">
                        Start (ms)
                        <input type="number" defaultValue={clip.startMs} id={`${d.dialogueId}-start`} className={`${input} mt-1 w-full`} />
                      </label>
                      <label className="text-xs text-slate-400">
                        End (ms)
                        <input type="number" defaultValue={clip.endMs} id={`${d.dialogueId}-end`} className={`${input} mt-1 w-full`} />
                      </label>
                      <button
                        className={`${btn.primary} self-end`}
                        onClick={() =>
                          saveTrim(d.dialogueId, {
                            startMs: Number((document.getElementById(`${d.dialogueId}-start`) as HTMLInputElement).value),
                            endMs: Number((document.getElementById(`${d.dialogueId}-end`) as HTMLInputElement).value),
                          })
                        }
                      >
                        Save as new version
                      </button>
                      <span className="self-end text-xs text-slate-500">
                        Trimming never modifies the master reel.
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

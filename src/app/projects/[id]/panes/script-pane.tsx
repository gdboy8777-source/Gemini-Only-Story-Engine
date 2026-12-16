"use client";

/** Script Editor: paste/parse, per-dialogue editing, validation report. */

import { useState } from "react";
import { Badge, btn, EmptyState, Err, input, Panel } from "../ui";

const SAMPLE = `সেদিন বিকেলে গ্রামের আকাশটা অন্ধকার হয়ে এসেছিল।
Rahim (curious, whispering): করিম, তুমি এখানে কী করছ?
Karim: আমি তোমার জন্য অপেক্ষা করছিলাম।
রহিম কথাটা শুনে কিছুক্ষণ চুপ করে রইল।
Rahim (angry): তুমি আমাকে আগে বলোনি কেন?
Karim (nervous): আমি ভয়ে কাউকে কিছু বলতে পারিনি।
হঠাৎ দূরে একটা অদ্ভুত শব্দ শোনা গেল।
Rahim (terrified, shouting): করিম! পালাও!
Karim (laughing while speaking): হাহাহা! তুমি এত ভয় পেয়ে গেলে?`;

type Props = {
  state: any;
  refresh: () => Promise<void>;
  run: (fn: () => Promise<Response>, msg?: string) => Promise<any>;
  busy: boolean;
};

export default function ScriptPane({ state, refresh, run, busy }: Props) {
  const [script, setScript] = useState<string | null>(null);
  const [report, setReport] = useState<any>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const text = script ?? state.story.script;

  const parse = () =>
    run(
      () =>
        fetch(`/api/stories/${state.story.id}/dialogues`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ script: text }),
        }),
      "Script parsed. Review the extracted dialogues below.",
    );

  const validate = async () => {
    const res = await fetch(`/api/stories/${state.story.id}/validate`);
    setReport(await res.json());
  };

  const patch = (dialogueId: string, body: Record<string, unknown>) =>
    run(
      () =>
        fetch(`/api/stories/${state.story.id}/dialogues`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dialogueId, ...body }),
        }),
      "Saved.",
    );

  const remove = (dialogueId: string) => {
    if (!confirm(`Delete dialogue ${dialogueId}?`)) return;
    return run(
      () =>
        fetch(`/api/stories/${state.story.id}/dialogues`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dialogueId }),
        }),
      "Dialogue deleted.",
    );
  };

  const addDialogue = () => {
    const speaker = prompt("Speaker name (e.g. Rahim or Narrator):", "Narrator");
    if (speaker === null) return;
    const t = prompt("Dialogue text:");
    if (!t) return;
    return run(
      () =>
        fetch(`/api/stories/${state.story.id}/dialogues`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ speaker, text: t }),
        }),
      "Dialogue added at the end (original order preserved).",
    );
  };

  const needsReview = state.dialogues.filter((d: any) => d.needsReview);

  return (
    <div className="space-y-6">
      <Panel
        title="Script source"
        hint={'Format: "Name (emotion, delivery): dialogue". Plain lines are narration. Lines indented by two spaces continue the previous dialogue. Comments start with # or //.'}
      >
        <textarea
          value={text}
          onChange={(e) => setScript(e.target.value)}
          rows={12}
          spellCheck={false}
          className={`${input} w-full font-mono text-sm`}
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={parse} disabled={busy} className={btn.primary}>
            Parse script
          </button>
          <button onClick={() => setScript(SAMPLE)} className={btn.subtle}>
            Load Bengali sample
          </button>
          <button onClick={validate} className={btn.subtle}>
            Run validation report
          </button>
          <button onClick={addDialogue} className={btn.subtle}>
            + Add dialogue
          </button>
          {script !== null && (
            <button onClick={() => setScript(null)} className={btn.subtle}>
              Discard edits
            </button>
          )}
        </div>
      </Panel>

      {report && (
        <Panel title="Validation report" hint={`Fix errors before generation. ${report.counts?.errors ?? 0} error(s), ${report.counts?.warnings ?? 0} warning(s).`}>
          <ul className="space-y-2">
            {report.issues?.length === 0 && <li className="text-sm text-emerald-300">No issues found.</li>}
            {(report.issues ?? []).map((i: any, idx: number) => (
              <li
                key={idx}
                className={`rounded-lg border px-3 py-2 text-sm ${
                  i.severity === "error"
                    ? "border-red-800 bg-red-950/40 text-red-200"
                    : i.severity === "warning"
                      ? "border-amber-800 bg-amber-950/40 text-amber-200"
                      : "border-slate-800 bg-slate-900 text-slate-300"
                }`}
              >
                <span className="mr-2 font-mono text-xs opacity-70">{i.dialogueId ?? i.characterName ?? "·"}</span>
                {i.message}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {needsReview.length > 0 && (
        <Panel title={`Needs review (${needsReview.length})`} hint="Confirm these speaker mappings before generation — nothing is lost or auto-assigned.">
          <ul className="space-y-2">
            {needsReview.map((d: any) => (
              <li key={d.id} className="rounded-lg border border-amber-800/60 bg-amber-950/30 p-3 text-sm">
                <div className="flex items-center gap-2">
                  <Badge status="needs_review" />
                  <span className="font-mono text-xs text-slate-400">{d.dialogueId}</span>
                  <strong>{d.speakerName}</strong>
                </div>
                <p className="mt-1 text-slate-300">{d.text}</p>
                <p className="mt-1 text-xs text-amber-200">{d.reviewReason}</p>
                <div className="mt-2 flex gap-2">
                  <button onClick={() => patch(d.dialogueId, { needsReview: false })} className={btn.subtle}>
                    Keep speaker
                  </button>
                  <button
                    onClick={() => {
                      const name = prompt("Correct speaker name:", d.speakerName);
                      if (name) patch(d.dialogueId, { speaker: name, needsReview: false });
                    }}
                    className={btn.subtle}
                  >
                    Change speaker
                  </button>
                  <button
                    onClick={() => patch(d.dialogueId, { speaker: "Narrator", needsReview: false })}
                    className={btn.subtle}
                  >
                    Mark as Narrator
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel
        title={`Dialogues (${state.dialogues.length})`}
        hint="Every dialogue keeps its original ID (D001…) and sequence index. Emotion and delivery never appear in the spoken text."
      >
        {state.dialogues.length === 0 ? (
          <EmptyState title="No dialogues yet" body="Paste a script above and press “Parse script”." />
        ) : (
          <ol className="space-y-2">
            {state.dialogues.map((d: any) => (
              <li key={d.id} className="rounded-lg border border-slate-800 bg-slate-900 p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-sky-300">{d.dialogueId}</span>
                  <strong className="text-slate-200">{d.speakerName}</strong>
                  {d.emotion && <Badge status="pending" />}
                  {d.emotion && <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">{d.emotion}</span>}
                  {d.delivery && <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">{d.delivery}</span>}
                  <span className="text-slate-500">seq {d.sequenceIndex}</span>
                  <button onClick={() => setEditing(editing === d.dialogueId ? null : d.dialogueId)} className="text-slate-400 underline hover:text-white">
                    {editing === d.dialogueId ? "close" : "edit"}
                  </button>
                  <button onClick={() => remove(d.dialogueId)} className="text-red-400 underline hover:text-red-300">
                    delete
                  </button>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-sm text-slate-300">{d.text}</p>
                {editing === d.dialogueId && (
                  <div className="mt-3 grid gap-2 rounded border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-2">
                    <label className="text-xs text-slate-400">
                      Text
                      <textarea
                        defaultValue={d.text}
                        rows={3}
                        className={`${input} mt-1 w-full`}
                        onBlur={(e) => e.target.value !== d.text && patch(d.dialogueId, { text: e.target.value })}
                      />
                    </label>
                    <div className="grid gap-2">
                      <label className="text-xs text-slate-400">
                        Speaker
                        <select
                          defaultValue={d.speakerName}
                          className={`${input} mt-1 w-full`}
                          onChange={(e) => patch(d.dialogueId, { speaker: e.target.value })}
                        >
                          {state.characters.map((c: any) => (
                            <option key={c.id}>{c.name}</option>
                          ))}
                          <option>Narrator</option>
                        </select>
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-xs text-slate-400">
                          Emotion
                          <input
                            defaultValue={d.emotion ?? ""}
                            className={`${input} mt-1 w-full`}
                            placeholder="e.g. curious"
                            onBlur={(e) => patch(d.dialogueId, { emotion: e.target.value })}
                          />
                        </label>
                        <label className="text-xs text-slate-400">
                          Delivery
                          <input
                            defaultValue={d.delivery ?? ""}
                            className={`${input} mt-1 w-full`}
                            placeholder="e.g. whispering"
                            onBlur={(e) => patch(d.dialogueId, { delivery: e.target.value })}
                          />
                        </label>
                        <label className="text-xs text-slate-400">
                          Pace
                          <select
                            defaultValue={d.pace ?? ""}
                            className={`${input} mt-1 w-full`}
                            onChange={(e) => patch(d.dialogueId, { pace: e.target.value || null })}
                          >
                            <option value="">—</option>
                            <option value="slow">slow</option>
                            <option value="normal">normal</option>
                            <option value="fast">fast</option>
                          </select>
                        </label>
                        <label className="text-xs text-slate-400">
                          Intensity (0–1)
                          <input
                            type="number"
                            min={0}
                            max={1}
                            step={0.1}
                            defaultValue={d.intensity ?? ""}
                            className={`${input} mt-1 w-full`}
                            onBlur={(e) => patch(d.dialogueId, { intensity: e.target.value === "" ? null : Number(e.target.value) })}
                          />
                        </label>
                        <label className="text-xs text-slate-400">
                          Pause before (ms)
                          <input
                            type="number"
                            min={0}
                            step={50}
                            defaultValue={d.pauseBeforeMs ?? ""}
                            className={`${input} mt-1 w-full`}
                            onBlur={(e) => patch(d.dialogueId, { pauseBeforeMs: e.target.value === "" ? null : Number(e.target.value) })}
                          />
                        </label>
                        <label className="text-xs text-slate-400">
                          Pause after (ms)
                          <input
                            type="number"
                            min={0}
                            step={50}
                            defaultValue={d.pauseAfterMs ?? ""}
                            className={`${input} mt-1 w-full`}
                            onBlur={(e) => patch(d.dialogueId, { pauseAfterMs: e.target.value === "" ? null : Number(e.target.value) })}
                          />
                        </label>
                      </div>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </Panel>
      <Err error={null} />
    </div>
  );
}

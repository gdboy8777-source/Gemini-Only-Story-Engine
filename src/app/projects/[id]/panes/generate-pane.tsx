"use client";

/** Generation Center: reel plans, sequential queue, retries, job log. */

import { useRef, useState } from "react";
import { Badge, btn, EmptyState, Err, Ok, Panel } from "../ui";

type Props = {
  state: any;
  refresh: () => Promise<void>;
  run: (fn: () => Promise<Response>, msg?: string) => Promise<any>;
  busy: boolean;
  setNotice: (s: string | null) => void;
  setError: (s: string | null) => void;
};

export default function GeneratePane({ state, refresh, run, busy, setNotice, setError }: Props) {
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const cancel = useRef(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  const sections: { reel: any; section: any }[] = state.reels.flatMap((r: any) =>
    r.sections.map((s: any) => ({ reel: r, section: s })),
  );
  const done = sections.filter((x) => x.section.status === "completed").length;
  const failed = sections.filter((x) => x.section.status === "failed");
  const pending = sections.filter((x) => x.section.status !== "completed");

  const generateOne = async (reelKey: string, index: number, label: string) => {
    setCurrent(`${label}`);
    setLocalError(null);
    try {
      const res = await fetch(`/api/stories/${state.story.id}/reels/${encodeURIComponent(reelKey)}/sections/${index}/generate`, {
        method: "POST",
      });
      const json = await res.json();
      if (json.status !== "completed") {
        setLocalError(`${label}: ${json.error ?? "failed"}`);
      } else if (json.cacheHit) {
        setLocalNotice(`${label}: served from cache — no new API request.`);
      }
      await refresh();
      return json;
    } catch (e) {
      setLocalError(`${label}: ${e instanceof Error ? e.message : "network error"}`);
      return { status: "failed" };
    }
  };

  /** Sequential queue — strictly one request at a time (default concurrency 1). */
  const runQueue = async (onlyFailed = false) => {
    cancel.current = false;
    setRunning(true);
    setLocalNotice(null);
    setLocalError(null);
    let generated = 0;
    for (const { reel, section } of sections) {
      if (cancel.current) break;
      const wanted = onlyFailed ? section.status === "failed" : section.status !== "completed";
      if (!wanted) continue;
      const res = await generateOne(reel.reelKey, section.sectionIndex, `${reel.reelKey} §${section.sectionIndex + 1}`);
      if (res?.status === "completed") generated += 1;
    }
    setRunning(false);
    setCurrent(null);
    setLocalNotice(`Queue finished — ${generated} section(s) generated.`);
  };

  const missingVoices = state.characters.filter((c: any) => !c.voiceId);

  return (
    <div className="space-y-6">
      <Panel
        title="Character Master Reels"
        hint="Generation is character-wise: one consolidated request per character reel (fewest safe sections), each dialogue carrying its own performance metadata. Identical work is reused from cache."
      >
        {missingVoices.length > 0 && (
          <p className="mb-3 rounded border border-amber-800/60 bg-amber-950/40 px-3 py-2 text-sm text-amber-200">
            {missingVoices.map((c: any) => c.name).join(", ")} still {missingVoices.length === 1 ? "has" : "have"} no
            assigned voice — assign voices in Characters &amp; Voices first.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            onClick={async () => {
              const json = await run(() => fetch(`/api/stories/${state.story.id}/reels`, { method: "POST" }));
              if (!json) return;
              const parts = [`Reel plans built: ${json.reels?.length ?? 0} character reel(s).`];
              if (json.autoAssigned?.length) {
                parts.push(`Auto-assigned voices: ${json.autoAssigned.join(", ")} — change any of them in Characters & Voices.`);
              }
              if (json.skipped?.length) {
                parts.push(`Skipped: ${json.skipped.join(", ")}.`);
              }
              setNotice(parts.join(" "));
            }}
            disabled={busy}
            className={btn.primary}
          >
            {state.reels.length ? "Rebuild reel plans" : "Build reel plans"}
          </button>
          <button onClick={() => runQueue(false)} disabled={running || busy || sections.length === 0} className={btn.primary}>
            ▶ {done > 0 ? "Generate remaining" : "Generate all reels"}
          </button>
          {running ? (
            <button onClick={() => (cancel.current = true)} className="rounded bg-amber-600 px-4 py-2 text-sm font-medium hover:bg-amber-500">
              ■ Stop after current
            </button>
          ) : (
            failed.length > 0 && (
              <button onClick={() => runQueue(true)} className={btn.danger}>
                Retry failed ({failed.length})
              </button>
            )
          )}
          <button
            onClick={() =>
              run(
                () =>
                  fetch(`/api/stories/${state.story.id}/reels/x/sections/0/generate`, { method: "DELETE" }),
                "Interrupted jobs reset to a retryable state.",
              )
            }
            disabled={busy}
            className={btn.subtle}
            title="Recover from an interrupted run (jobs stuck in “generating”)"
          >
            Recover interrupted jobs
          </button>
        </div>
        <Err error={localError} />
        <Ok msg={localNotice} />

        {sections.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title="No reel plans yet"
              body={"Press \"Build reel plans\" — the engine groups every character's dialogue (original order) into consolidated requests."}
            />
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {state.reels.map((r: any) => (
              <div key={r.id} className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{r.characterId ? state.characters.find((c: any) => c.id === r.characterId)?.name ?? r.reelKey : r.reelKey}</strong>
                  <span className="font-mono text-xs text-slate-500">{r.reelKey}</span>
                  <Badge status={r.status} />
                  <span className="text-xs text-slate-500">
                    {r.dialogueCount} dialogues · {r.sectionCount} section(s)
                  </span>
                  <a className="text-xs text-sky-300 underline" href={`/api/stories/${state.story.id}/reels/${encodeURIComponent(r.reelKey)}/audio`}>
                    ⬇ reel audio
                  </a>
                </div>
                <div className="mt-3 space-y-2">
                  {r.sections.map((s: any) => (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm"
                    >
                      <span className="font-mono text-xs text-slate-400">
                        §{s.sectionIndex + 1} {s.label}
                      </span>
                      <Badge status={s.status} />
                      {(s.dialogueIds ?? []).length > 0 && (
                        <span className="text-xs text-slate-500">{(s.dialogueIds ?? []).length} turns</span>
                      )}
                      {s.attempts > 0 && <span className="text-xs text-slate-500">attempts: {s.attempts}</span>}
                      {!running && s.status !== "generating" && (
                        <button
                          onClick={() => generateOne(r.reelKey, s.sectionIndex, `${r.reelKey} §${s.sectionIndex + 1}`)}
                          className="text-slate-400 underline hover:text-white"
                        >
                          {s.status === "completed" ? "regenerate" : "generate"}
                        </button>
                      )}
                      {s.audioFile && (
                        <a
                          className="text-sky-300 underline"
                          href={`/api/stories/${state.story.id}/reels/${encodeURIComponent(r.reelKey)}/audio`}
                        >
                          listen
                        </a>
                      )}
                      {s.error && <span className="w-full text-xs text-red-400">{s.error}</span>}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="Job log" hint="Every generation job: status, attempts, model, request hash, errors. Completed work is never re-generated on restart — identical requests hit the cache.">
        {state.jobs.length === 0 ? (
          <EmptyState title="No jobs yet" body="Generation jobs appear here with full status and error details." />
        ) : (
          <div className="space-y-1">
            {state.jobs.map((j: any) => (
              <div key={j.id} className="flex flex-wrap items-center gap-2 rounded border border-slate-800 bg-slate-900 px-3 py-2 text-xs">
                <span className="font-mono text-slate-400">{j.jobKey}</span>
                <Badge status={j.status} />
                <span className="text-slate-500">{j.model}</span>
                <span className="text-slate-500">voice {j.voiceId}</span>
                <span className="text-slate-500">attempt {j.attemptCount}/{j.maxAttempts}</span>
                <span className="font-mono text-slate-600">{(j.requestHash ?? "").slice(0, 12)}</span>
                {j.errorMessage && <span className="w-full text-red-400">{j.errorMessage}</span>}
              </div>
            ))}
          </div>
        )}
      </Panel>
      {current && running && <p className="text-sm text-sky-300 animate-pulse">Generating {current}…</p>}
    </div>
  );
}

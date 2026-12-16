"use client";

/** Master Reel Library: listen to reels/sections, re-segment without TTS. */

import { Badge, btn, EmptyState, Panel, AudioPlayer } from "../ui";

type Props = {
  state: any;
  refresh: () => Promise<void>;
  run: (fn: () => Promise<Response>, msg?: string) => Promise<any>;
  busy: boolean;
};

export default function ReelsPane({ state, refresh, run, busy }: Props) {
  const segment = () =>
    run(
      () => fetch(`/api/stories/${state.story.id}/segment`, { method: "POST" }),
      "Alignment & segmentation complete — no TTS requests were made.",
    );

  return (
    <div className="space-y-6">
      <Panel
        title="Master Reel Library"
        hint="Original character reels are preserved forever (versions never overwrite). Segmentation re-runs from these reels without calling the TTS API again."
      >
        {state.reels.length === 0 ? (
          <EmptyState title="No reels generated yet" body="Build and generate character reels in the Generation Center first." />
        ) : (
          <div className="space-y-4">
            {state.reels.map((r: any) => {
              const char = state.characters.find((c: any) => c.id === r.characterId);
              const completed = r.sections.filter((s: any) => s.status === "completed").length;
              return (
                <div key={r.id} className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{char?.name ?? r.reelKey}</strong>
                    <span className="font-mono text-xs text-slate-500">{r.reelKey}</span>
                    <Badge status={r.status} />
                    <span className="text-xs text-slate-500">
                      {completed}/{r.sections.length} sections · {r.dialogueCount} dialogues · version {r.version}
                    </span>
                  </div>
                  {r.voiceSnapshot && (
                    <p className="mt-1 text-xs text-slate-500">
                      Locked profile: {r.voiceSnapshot.voiceId} · {r.voiceSnapshot.modelId}
                      {r.voiceSnapshot.language ? ` · ${r.voiceSnapshot.language}` : ""}
                    </p>
                  )}
                  {completed > 0 && (
                    <AudioPlayer
                      src={`/api/stories/${state.story.id}/reels/${encodeURIComponent(r.reelKey)}/audio`}
                      label="Combined logical master reel (sections stay stored separately)"
                    />
                  )}
                  <div className="mt-2 space-y-1">
                    {r.sections.map((s: any) => (
                      <div key={s.id} className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span className="font-mono">
                          §{s.sectionIndex + 1} {s.label}
                        </span>
                        <Badge status={s.status} />
                        {s.audioFile && <span className="text-slate-600">{s.audioFile}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button onClick={segment} disabled={busy} className={btn.primary}>
            Run alignment &amp; segmentation
          </button>
          <span className="self-center text-xs text-slate-500">
            Uses existing reel audio only — safe to re-run any number of times.
          </span>
        </div>
      </Panel>
    </div>
  );
}

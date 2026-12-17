"use client";

/** Timeline Editor: chronological assembly, playback, export. */

import { Badge, btn, EmptyState, Panel } from "../ui";

type Props = {
  state: any;
  refresh: () => Promise<void>;
  run: (fn: () => Promise<Response>, msg?: string) => Promise<any>;
  busy: boolean;
};

export default function TimelinePane({ state, refresh, run, busy }: Props) {
  const assemble = () =>
    run(
      () => fetch(`/api/stories/${state.story.id}/assemble`, { method: "POST" }),
      "Final story assembled in original script order.",
    );

  return (
    <div className="space-y-6">
      <Panel
        title="Story timeline (original order)"
        hint="GENERATE BY CHARACTER · SEGMENT BY DIALOGUE · ASSEMBLE BY ORIGINAL STORY ORDER. Clips are placed strictly by sequence index; pauses are configurable; source reels stay untouched."
      >
        {state.clips.length === 0 ? (
          <EmptyState title="Nothing to assemble yet" body="Generate reels and run segmentation first — then the timeline builds automatically here." />
        ) : (
          <ol className="space-y-1">
            {state.dialogues.map((d: any, i: number) => {
              const clip = state.clips.find((c: any) => c.dialogueId === d.dialogueId);
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm">
                  <span className="w-10 text-xs text-slate-500">{i + 1}</span>
                  <span className="font-mono text-xs text-sky-300">{d.dialogueId}</span>
                  <strong className="text-slate-200">{d.speakerName}</strong>
                  {d.emotion && <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">{d.emotion}</span>}
                  {clip ? <Badge status={clip.alignmentStatus} /> : <Badge status="not_started" />}
                  <span className="max-w-[40ch] truncate text-slate-400">{d.text}</span>
                  {clip?.audioFile && (
                    <audio
                      controls
                      preload="none"
                      className="ml-auto h-8 w-64"
                      src={`/api/stories/${state.story.id}/clips/${encodeURIComponent(d.dialogueId)}/audio?v=${clip.version}`}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button onClick={assemble} disabled={busy || state.clips.length === 0} className={btn.primary}>
            Assemble final story
          </button>
          {state.final && (
            <>
              <audio controls className="h-9 w-72" src={`/api/stories/${state.story.id}/audio?v=${state.final.version}`} />
              <a href={`/api/stories/${state.story.id}/audio`} className={btn.good} download>
                ⬇ Download final WAV
              </a>
              <span className="text-xs text-slate-500">
                audio/final/final_story_v{String(state.final.version).padStart(3, "0")}.wav (all versions preserved)
              </span>
            </>
          )}
        </div>
      </Panel>

      <Panel title="Export" hint="The project export contains the full manifest (script, dialogue metadata, voice profiles, clip timings, settings — never secrets) plus every audio asset.">
        <div className="flex flex-wrap gap-2">
          <a href={`/api/stories/${state.story.id}/export`} className={btn.primary} download>
            ⬇ Export project (.tar)
          </a>
          <a href={`/api/stories/${state.story.id}/audio`} className={btn.subtle} download>
            ⬇ Export final story (.wav)
          </a>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Restore: POST the manifest JSON to <code className="text-sky-300">/api/stories</code> (re-creates the
          project with dialogue metadata), or extract the tar under <code className="text-sky-300">.data/projects/&lt;id&gt;/</code>.
        </p>
      </Panel>
    </div>
  );
}

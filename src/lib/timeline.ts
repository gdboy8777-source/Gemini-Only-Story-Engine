/**
 * Chronological story timeline assembly.
 *
 * GENERATE BY CHARACTER. SEGMENT BY DIALOGUE. ASSEMBLE BY ORIGINAL STORY ORDER.
 *
 * The final story is reassembled strictly by each dialogue's `sequence_index`
 * — never grouped by character. Editing is non-destructive: clips are slices of
 * preserved master reels; this module only concatenates PCM and reports
 * placements.
 */

import { concatPcm, microFade, pcmDurationMs, SAMPLE_RATE } from "./wav.ts";

export type TimelineClip = {
  dialogueId: string;
  sequenceIndex: number;
  characterName: string;
  pcm: Buffer;
  /** Extra silence to keep AFTER this turn (beyond the assembled gap). */
  pauseAfterMs?: number | null;
  pauseBeforeMs?: number | null;
  muted?: boolean;
};

export type TimelinePlacement = {
  dialogueId: string;
  sequenceIndex: number;
  characterName: string;
  startMs: number;
  endMs: number;
  gapAfterMs: number;
  muted: boolean;
};

export type AssembledStory = {
  pcm: Buffer;
  durationMs: number;
  placements: TimelinePlacement[];
};

export type AssembleOptions = {
  sampleRate?: number;
  /** Base pause inserted between dialogue turns. */
  defaultGapMs?: number;
  /** Micro-fade applied at each splice to prevent clicks (never across speech). */
  fadeMs?: number;
};

/**
 * Assemble clips into the original story order (sorted by sequence_index,
 * ties broken by input order). Natural pauses come from per-dialogue pause
 * overrides plus the configurable base gap. Intentional silence already inside
 * a clip is preserved untouched.
 */
export function assembleTimeline(clips: TimelineClip[], opts: AssembleOptions = {}): AssembledStory {
  const sampleRate = opts.sampleRate ?? SAMPLE_RATE;
  const defaultGapMs = opts.defaultGapMs ?? 250;
  const fadeMs = opts.fadeMs ?? 3;

  const ordered = [...clips].sort((a, b) => a.sequenceIndex - b.sequenceIndex);
  const parts: Buffer[] = [];
  const placements: TimelinePlacement[] = [];
  let cursor = 0;

  ordered.forEach((clip, i) => {
    const muted = Boolean(clip.muted);
    // A muted clip KEEPS its timeline slot (silence replaces the audio) so the
    // timing of surrounding dialogue is preserved.
    const realPcm = clip.pcm;
    const pcm = muted ? Buffer.alloc(realPcm.length) : microFade(realPcm, fadeMs, sampleRate);
    const gapBefore = i === 0 ? 0 : Math.max(defaultGapMs, clip.pauseBeforeMs ?? 0, ordered[i - 1].pauseAfterMs ?? 0);
    if (i > 0) {
      cursor += gapBefore;
    }
    const startMs = cursor;
    const dur = pcmDurationMs(pcm, sampleRate);
    if (i > 0) parts.push(Buffer.alloc(Math.round(sampleRate * (gapBefore / 1000)) * 2));
    if (pcm.length > 0) parts.push(pcm);
    cursor += dur;
    placements.push({
      dialogueId: clip.dialogueId,
      sequenceIndex: clip.sequenceIndex,
      characterName: clip.characterName,
      startMs,
      endMs: cursor,
      gapAfterMs: 0,
      muted,
    });
    if (i < ordered.length - 1) {
      const gapAfter = Math.max(defaultGapMs, clip.pauseAfterMs ?? 0, ordered[i + 1].pauseBeforeMs ?? 0);
      placements[placements.length - 1].gapAfterMs = gapAfter;
    }
  });

  const total = Buffer.concat(parts);
  return { pcm: total, durationMs: pcmDurationMs(total, sampleRate), placements };
}

/**
 * Merge reel sections into one logical master reel (used when a long reel was
 * split). Sections are concatenated with the same click guard; the per-section
 * files are always preserved separately.
 */
export function combineSections(
  sectionPcms: Buffer[],
  gapMs = 0,
  fadeMs = 3,
  sampleRate = SAMPLE_RATE,
): Buffer {
  const faded = sectionPcms.map((p) => microFade(p, fadeMs, sampleRate));
  return concatPcm(faded, gapMs, sampleRate);
}

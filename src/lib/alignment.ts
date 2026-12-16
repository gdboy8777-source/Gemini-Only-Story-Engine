/**
 * Master reel alignment & automatic segmentation.
 *
 * The engine NEVER uses crude character-count timing as a primary method.
 * Boundaries come from actual audio evidence:
 *
 *   1. silence/VAD gap detection against the known turn list
 *   2. monotonic matching of gaps to turn boundaries with confidence scoring
 *   3. proportional interpolation ONLY as a last resort, explicitly labelled
 *      "estimated" — never "verified"
 *
 * Word-level timestamps: Gemini TTS responses do not carry timestamps (checked
 * against the current API schema, 2026-12), so dialogue-level timing is what
 * this stage can verify. The `AlignmentMethod` seam exists so an external
 * forced-aligner / ASR (e.g. a Bengali-capable whisper model) can be plugged in
 * without touching the rest of the pipeline (see docs/AUDIO_SEGMENTATION.md).
 */

import {
  detectSilences,
  pcmDurationMs,
  slicePcm,
  SAMPLE_RATE,
  type SilenceGap,
} from "./wav.ts";

export type AlignmentMethod =
  | "silence-vad"
  | "silence-vad-mixed"
  | "proportional-estimated"
  | "manual"
  | "single-turn";

export type ClipBoundary = {
  dialogueId: string;
  startMs: number;
  endMs: number;
  /** Silence kept before/after the detected speech (safety margin, ms). */
  trimStartMs: number;
  trimEndMs: number;
  alignmentStatus: "verified" | "suggested" | "estimated" | "manual";
  confidence: number;
  method: AlignmentMethod;
};

export type AlignmentResult = {
  clips: ClipBoundary[];
  method: AlignmentMethod;
  durationMs: number;
  warnings: string[];
  gapsUsed: (SilenceGap | null)[];
};

export type AlignOptions = {
  sampleRate?: number;
  /** RMS threshold (dBFS) below which a frame counts as silence. */
  thresholdDb?: number;
  /** Minimum silence run that can separate two turns. */
  minGapMs?: number;
  /** Silence padding kept on both sides of every cut (never cuts speech). */
  safetyMarginMs?: number;
};

/**
 * Align a known ordered turn list against generated reel audio and produce a
 * clip boundary for every dialogue.
 */
export function alignTurns(
  turns: { dialogueId: string }[],
  pcm: Buffer,
  opts: AlignOptions = {},
): AlignmentResult {
  const sampleRate = opts.sampleRate ?? SAMPLE_RATE;
  const thresholdDb = opts.thresholdDb ?? -45;
  const minGapMs = opts.minGapMs ?? 250;
  const safetyMarginMs = opts.safetyMarginMs ?? 60;
  const durationMs = pcmDurationMs(pcm, sampleRate);
  const warnings: string[] = [];

  if (turns.length === 0) {
    return { clips: [], method: "single-turn", durationMs, warnings: ["No turns to align."], gapsUsed: [] };
  }

  if (turns.length === 1) {
    return {
      clips: [
        {
          dialogueId: turns[0].dialogueId,
          startMs: 0,
          endMs: durationMs,
          trimStartMs: 0,
          trimEndMs: 0,
          alignmentStatus: "verified",
          confidence: 1,
          method: "single-turn",
        },
      ],
      method: "single-turn",
      durationMs,
      warnings,
      gapsUsed: [],
    };
  }

  const gaps = detectSilences(pcm, { sampleRate, thresholdDb, minGapMs });
  const need = turns.length - 1;

  // boundaryCuts[k] = the cut between turn k and k+1.
  let cuts: number[];
  let boundaryGaps: (SilenceGap | null)[];
  let method: AlignmentMethod;
  let status: ClipBoundary["alignmentStatus"];
  let confidence: number;

  if (gaps.length === need) {
    // Perfect evidence: exactly one silence gap per boundary, in order.
    boundaryGaps = gaps;
    cuts = gaps.map((g) => (g.startMs + g.endMs) / 2);
    method = "silence-vad";
    status = gaps.every((g) => g.avgDb < thresholdDb && g.durationMs >= minGapMs) ? "verified" : "suggested";
    confidence = scoreConfidence(gaps, thresholdDb, minGapMs);
  } else if (gaps.length > need) {
    // In-speech pauses create extra gaps: choose the best `need` gaps in
    // monotonic order (dynamic programming against an even-spacing prior).
    const chosen = chooseBestGaps(gaps, need, durationMs);
    boundaryGaps = chosen;
    cuts = chosen.map((g) => (g.startMs + g.endMs) / 2);
    method = "silence-vad-mixed";
    status = "suggested";
    confidence = scoreConfidence(chosen, thresholdDb, minGapMs) * 0.85;
    warnings.push(
      `${gaps.length} silence gaps found for ${need} turn boundaries; selected the ${need} strongest ` +
        `gaps in order. Boundaries are marked "suggested" — review before final export.`,
    );
  } else {
    // Not enough gaps: use detected gaps where they fit, interpolate the rest.
    const result = interpolateBoundaries(gaps, need, durationMs);
    cuts = result.cuts;
    boundaryGaps = result.gaps;
    method = "proportional-estimated";
    status = "estimated";
    confidence = result.confidence;
    warnings.push(
      `Only ${gaps.length} of ${need} turn gaps were detected in the audio. Remaining boundaries are ` +
        `proportional ESTIMATES (never marked verified) — correct them manually before final export.`,
    );
  }

  const clips: ClipBoundary[] = turns.map((t, i) => {
    // Boundary k sits at a detected silence gap; the safety margin extends INTO
    // that silence on both sides so a clip never loses the first consonant or
    // the last vowel:
    //   turn k ends     at gapStart + m
    //   turn k+1 starts at gapEnd   - m      (m = min(margin, gap/2))
    const gapBefore = i === 0 ? null : boundaryGaps[i - 1];
    const gapAfter = i === turns.length - 1 ? null : boundaryGaps[i];
    const mBefore = gapBefore ? Math.min(safetyMarginMs, gapBefore.durationMs / 2) : 0;
    const mAfter = gapAfter ? Math.min(safetyMarginMs, gapAfter.durationMs / 2) : 0;

    const startMs =
      i === 0 ? 0 : Math.round(Math.max(0, gapBefore ? gapBefore.endMs - mBefore : cuts[i - 1]));
    const endMs =
      i === turns.length - 1
        ? durationMs
        : Math.round(Math.min(durationMs, gapAfter ? gapAfter.startMs + mAfter : cuts[i]));

    return {
      dialogueId: t.dialogueId,
      startMs,
      endMs: Math.max(endMs, startMs + 1),
      trimStartMs: i === 0 ? 0 : Math.round(mBefore),
      trimEndMs: i === turns.length - 1 ? 0 : Math.round(mAfter),
      alignmentStatus: status,
      confidence:
        i === 0 || i === turns.length - 1 ? Math.round(Math.min(1, confidence + 0.1) * 100) / 100 : confidence,
      method,
    };
  });

  // Sanity: enforce monotonic non-overlapping slices.
  for (let i = 1; i < clips.length; i++) {
    if (clips[i].startMs < clips[i - 1].endMs) {
      clips[i].startMs = clips[i - 1].endMs;
      if (clips[i].alignmentStatus === "verified") clips[i].alignmentStatus = "suggested";
    }
    if (clips[i].endMs <= clips[i].startMs) {
      clips[i].endMs = Math.min(durationMs, clips[i].startMs + 1);
    }
  }

  return { clips, method, durationMs, warnings, gapsUsed: boundaryGaps };
}

/** Extract clip PCM using aligned boundaries (margin already applied). */
export function extractClip(pcm: Buffer, clip: ClipBoundary, sampleRate = SAMPLE_RATE): Buffer {
  return slicePcm(pcm, clip.startMs, clip.endMs, sampleRate);
}

function scoreConfidence(gaps: SilenceGap[], thresholdDb: number, minGapMs: number): number {
  if (gaps.length === 0) return 0.2;
  let score = 0;
  for (const g of gaps) {
    const depth = Math.min(1, Math.max(0, (thresholdDb - g.avgDb) / 20)); // deeper silence → better
    const length = Math.min(1, g.durationMs / (minGapMs * 2));
    score += 0.5 * depth + 0.5 * length;
  }
  return Math.round(Math.min(0.99, score / gaps.length) * 100) / 100;
}

/** Pick `need` gaps in increasing order, minimising deviation from even spacing. */
function chooseBestGaps(gaps: SilenceGap[], need: number, durationMs: number): SilenceGap[] {
  const n = gaps.length;
  const target = (k: number) => (durationMs * (k + 1)) / (need + 1);
  const cost = (g: SilenceGap, k: number) => {
    const mid = (g.startMs + g.endMs) / 2;
    const dev = Math.abs(mid - target(k)) / Math.max(1, durationMs);
    const quality = 1 - Math.min(1, g.durationMs / Math.max(1, durationMs / need / 2)) * 0.25;
    return dev * quality;
  };
  const dp: number[][] = Array.from({ length: need }, () => Array(n).fill(Infinity));
  const prev: number[][] = Array.from({ length: need }, () => Array(n).fill(-1));
  for (let i = 0; i < n; i++) dp[0][i] = cost(gaps[i], 0);
  for (let k = 1; k < need; k++) {
    for (let i = k; i < n; i++) {
      for (let j = k - 1; j < i; j++) {
        const c = dp[k - 1][j] + cost(gaps[i], k);
        if (c < dp[k][i]) {
          dp[k][i] = c;
          prev[k][i] = j;
        }
      }
    }
  }
  let best = -1;
  let bestCost = Infinity;
  for (let i = need - 1; i < n; i++) {
    if (dp[need - 1][i] < bestCost) {
      bestCost = dp[need - 1][i];
      best = i;
    }
  }
  const chosen: SilenceGap[] = [];
  let k = need - 1;
  let i = best;
  while (k >= 0 && i >= 0) {
    chosen.unshift(gaps[i]);
    i = prev[k][i];
    k--;
  }
  return chosen;
}

function interpolateBoundaries(
  gaps: SilenceGap[],
  need: number,
  durationMs: number,
): { cuts: number[]; gaps: (SilenceGap | null)[]; confidence: number } {
  const cuts: number[] = [];
  const used: (SilenceGap | null)[] = [];
  const mids = gaps.map((g) => (g.startMs + g.endMs) / 2);
  let gi = 0;
  for (let k = 0; k < need; k++) {
    const expected = (durationMs * (k + 1)) / (need + 1);
    if (gi < mids.length && Math.abs(mids[gi] - expected) < durationMs / (need + 1) / 2) {
      cuts.push(mids[gi]);
      used.push(gaps[gi]);
      gi++;
    } else {
      cuts.push(expected);
      used.push(null);
    }
  }
  return { cuts, gaps: used, confidence: 0.4 };
}

/**
 * Audio quality-control engine.
 *
 * Automated checks run on every generated asset; a successful API call is NOT
 * treated as a perfect clip. Human review flags are stored separately
 * (approved / needs_correction / wrong_pronunciation / wrong_emotion /
 * wrong_voice / cut_off_word / unnatural_pause / other).
 */

import { parseWav, pcmDurationMs, peakLevel, rmsDb, SAMPLE_RATE } from "./wav.ts";
import { estimateSpeechMs } from "./reels.ts";

export type QcIssue = {
  code:
    | "missing_file"
    | "invalid_header"
    | "wrong_sample_rate"
    | "wrong_channels"
    | "empty_audio"
    | "too_short"
    | "too_long"
    | "clipping"
    | "excessive_silence"
    | "invalid_codec";
  severity: "error" | "warning";
  message: string;
};

export type QcReport = {
  ok: boolean;
  durationMs: number;
  issues: QcIssue[];
  estimates: { expectedMinMs: number; expectedMaxMs: number; note: string };
};

export const REVIEW_FLAGS = [
  "approved",
  "needs_correction",
  "wrong_pronunciation",
  "wrong_emotion",
  "wrong_voice",
  "cut_off_word",
  "unnatural_pause",
  "other",
] as const;

export type ReviewFlag = (typeof REVIEW_FLAGS)[number];

/**
 * Run automated checks on a generated WAV payload.
 * `spokenText` enables duration expectations — those are ESTIMATES (labelled).
 */
export function checkAudio(payload: Buffer | null, spokenText?: string): QcReport {
  const issues: QcIssue[] = [];
  const est = spokenText ? estimateSpeechMs(spokenText) : 0;
  const expectedMinMs = Math.round(est * 0.4);
  const expectedMaxMs = Math.round(est * 3) + 2000;

  if (!payload || payload.length === 0) {
    return {
      ok: false,
      durationMs: 0,
      issues: [{ code: "missing_file", severity: "error", message: "Audio file is missing or empty." }],
      estimates: { expectedMinMs, expectedMaxMs, note: "Duration expectations are estimates only." },
    };
  }

  const wav = parseWav(payload);
  if (!wav) {
    issues.push({
      code: "invalid_header",
      severity: "error",
      message: "Not a valid RIFF/WAVE file — header could not be parsed.",
    });
    return {
      ok: false,
      durationMs: 0,
      issues,
      estimates: { expectedMinMs, expectedMaxMs, note: "Duration expectations are estimates only." },
    };
  }
  if (wav.bitsPerSample !== 16) {
    issues.push({ code: "invalid_codec", severity: "error", message: `Unexpected codec: ${wav.bitsPerSample}-bit (expected 16-bit PCM).` });
  }
  if (wav.sampleRate !== SAMPLE_RATE) {
    issues.push({
      code: "wrong_sample_rate",
      severity: "warning",
      message: `Sample rate ${wav.sampleRate} Hz differs from pipeline rate ${SAMPLE_RATE} Hz.`,
    });
  }
  if (wav.channels !== 1) {
    issues.push({ code: "wrong_channels", severity: "warning", message: `Channel count ${wav.channels} (expected mono).` });
  }

  const durationMs = pcmDurationMs(wav.pcm, wav.sampleRate);
  if (wav.pcm.length < 320) {
    issues.push({ code: "empty_audio", severity: "error", message: "Audio contains almost no samples." });
  }
  if (spokenText) {
    if (durationMs < expectedMinMs) {
      issues.push({
        code: "too_short",
        severity: "error",
        message: `Duration ${durationMs} ms is far below the estimated ${expectedMinMs} ms for this text (possible cut-off or missing dialogue).`,
      });
    } else if (durationMs > expectedMaxMs) {
      issues.push({
        code: "too_long",
        severity: "warning",
        message: `Duration ${durationMs} ms is far above the estimated ${expectedMaxMs} ms for this text (possible repetition or excessive silence).`,
      });
    }
  }
  if (peakLevel(wav.pcm) >= 32700) {
    issues.push({ code: "clipping", severity: "warning", message: "Peak level touches full scale — possible clipping." });
  }

  // Excessive silence: majority of the clip below the speech floor.
  const quiet = rmsDb(wav.pcm) < -55;
  if (quiet && durationMs > 1500) {
    issues.push({
      code: "excessive_silence",
      severity: "warning",
      message: "Clip is almost entirely silence (possible empty generation).",
    });
  }

  return {
    ok: issues.every((i) => i.severity !== "error"),
    durationMs,
    issues,
    estimates: {
      expectedMinMs,
      expectedMaxMs,
      note: "Duration expectations are estimates based on text length — labelled as estimates, never exact.",
    },
  };
}

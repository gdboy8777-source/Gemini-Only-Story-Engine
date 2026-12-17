// Run with: node --test tests/
// Test I (Bengali segmentation quality) + alignment/segmentation recovery (Test D core).
// Synthetic PCM with known speech/silence regions — boundaries are checked
// against GROUND TRUTH, not approximate timings.
import test from "node:test";
import assert from "node:assert/strict";
import { alignTurns, extractClip } from "../src/lib/alignment.ts";
import { detectSilences, wrapPcm, pcmDurationMs, slicePcm, SAMPLE_RATE, peakLevel } from "../src/lib/wav.ts";

/** Build mono 16-bit PCM: `regions` = [{ startMs, endMs, kind: 'speech'|'silence' }]. */
function synthPcm(regions, sampleRate = SAMPLE_RATE) {
  const totalMs = Math.max(...regions.map((r) => r.endMs));
  const totalSamples = Math.round((totalMs / 1000) * sampleRate);
  const buf = Buffer.alloc(totalSamples * 2);
  for (const r of regions) {
    const s = Math.round((r.startMs / 1000) * sampleRate);
    const e = Math.round((r.endMs / 1000) * sampleRate);
    for (let i = s; i < e; i++) {
      // Pseudo-speech: varying amplitude well above the silence floor.
      const v = r.kind === "speech" ? Math.round(9000 * Math.sin(i / 7) + 4000 * Math.sin(i / 23)) : 0;
      buf.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i * 2);
    }
  }
  return buf;
}

const SCENE = [
  { startMs: 0, endMs: 1000, kind: "speech" },
  { startMs: 1000, endMs: 1500, kind: "silence" },
  { startMs: 1500, endMs: 2500, kind: "speech" },
  { startMs: 2500, endMs: 3200, kind: "silence" },
  { startMs: 3200, endMs: 4000, kind: "speech" },
];

test("silence detection finds the known gaps", () => {
  const pcm = synthPcm(SCENE);
  const gaps = detectSilences(pcm, { minGapMs: 250 });
  assert.equal(gaps.length, 2);
  assert.ok(Math.abs(gaps[0].startMs - 1000) <= 20);
  assert.ok(Math.abs(gaps[0].endMs - 1500) <= 20);
  assert.ok(Math.abs(gaps[1].startMs - 2500) <= 20);
});

test("Test I: verified boundaries keep first and last speech intact", () => {
  const pcm = synthPcm(SCENE);
  const turns = [{ dialogueId: "D001" }, { dialogueId: "D002" }, { dialogueId: "D003" }];
  const result = alignTurns(turns, pcm, { minGapMs: 250, safetyMarginMs: 60 });
  assert.equal(result.method, "silence-vad");
  assert.equal(result.clips.length, 3);
  assert.ok(result.clips.every((c) => c.alignmentStatus === "verified" || c.alignmentStatus === "suggested"));

  const [c1, c2, c3] = result.clips;
  // Non-overlapping, monotonic.
  assert.ok(c1.endMs <= c2.startMs && c2.endMs <= c3.startMs);
  // Turn 1 starts at 0 and covers the first speech (first word preserved).
  assert.equal(c1.startMs, 0);
  assert.ok(c1.endMs >= 1000, `turn1 end ${c1.endMs} must reach the end of its speech`);
  assert.ok(c1.endMs <= 1500, "and must not eat turn 2's speech");
  // Turn 2 covers 1500–2500 exactly (no clipped syllables at either edge).
  assert.ok(c2.startMs >= 1400 && c2.startMs <= 1500, `turn2 start ${c2.startMs}`);
  assert.ok(c2.endMs >= 2500 && c2.endMs <= 2600, `turn2 end ${c2.endMs}`);
  // Turn 3 reaches the end (last word preserved).
  assert.ok(c3.startMs >= 3100 && c3.startMs <= 3200, `turn3 start ${c3.startMs}`);
  assert.equal(c3.endMs, result.durationMs);

  // Extraction returns real audio for every clip.
  for (const c of result.clips) {
    const clip = extractClip(pcm, c);
    assert.ok(clip.length > 0);
  }
});

test("safety margin never cuts speech: clips contain their full speech region", () => {
  const pcm = synthPcm(SCENE);
  const result = alignTurns([{ dialogueId: "A" }, { dialogueId: "B" }, { dialogueId: "C" }], pcm, {
    safetyMarginMs: 60,
  });
  // Verify with ground truth: clip B must include samples 1500..2500 ms.
  const clipB = extractClip(pcm, result.clips[1]);
  const offset = result.clips[1].startMs;
  for (const ms of [1510, 2000, 2490]) {
    const idx = Math.round(((ms - offset) / 1000) * SAMPLE_RATE) * 2;
    assert.ok(Math.abs(clipB.readInt16LE(idx)) > 100, `speech sample at ${ms}ms must be inside clip B`);
  }
});

test("extra in-speech pauses: best gaps are selected and marked suggested", () => {
  // 3 turns (2 boundaries needed) but 3 gaps — one is an in-speech pause.
  const pcm = synthPcm([
    { startMs: 0, endMs: 800, kind: "speech" },
    { startMs: 800, endMs: 1100, kind: "silence" }, // in-speech pause (extra)
    { startMs: 1100, endMs: 1900, kind: "speech" },
    { startMs: 1900, endMs: 2500, kind: "silence" }, // real boundary
    { startMs: 2500, endMs: 3300, kind: "speech" },
    { startMs: 3300, endMs: 3900, kind: "silence" }, // real boundary
    { startMs: 3900, endMs: 4700, kind: "speech" },
  ]);
  const result = alignTurns([{ dialogueId: "D1" }, { dialogueId: "D2" }, { dialogueId: "D3" }], pcm, {
    minGapMs: 250,
  });
  assert.equal(result.method, "silence-vad-mixed");
  assert.equal(result.clips.length, 3);
  assert.ok(result.warnings.length > 0);
  assert.ok(result.clips.every((c) => c.alignmentStatus !== "verified"));
  // The strongest (longest) gaps were chosen: boundaries near 2200 and 3600.
  assert.ok(result.clips[1].startMs >= 2000 && result.clips[1].startMs <= 2500, "first boundary picked the 600ms gap");
  assert.ok(result.clips[2].startMs >= 3300 && result.clips[2].startMs <= 3900, "second boundary picked the 600ms gap");
});

test("missing gaps → proportional ESTIMATES, never verified (with warning)", () => {
  // No internal silence at all.
  const pcm = synthPcm([{ startMs: 0, endMs: 3000, kind: "speech" }]);
  const result = alignTurns([{ dialogueId: "D1" }, { dialogueId: "D2" }, { dialogueId: "D3" }], pcm, {
    minGapMs: 250,
  });
  assert.equal(result.method, "proportional-estimated");
  assert.ok(result.clips.every((c) => c.alignmentStatus === "estimated"));
  assert.ok(result.warnings.some((w) => w.includes("ESTIMATE")));
  assert.equal(result.clips.length, 3);
  // Coverage is still complete and ordered.
  assert.equal(result.clips[0].startMs, 0);
  assert.equal(result.clips[2].endMs, result.durationMs);
});

test("single-turn reels map 1:1 and are verified", () => {
  const pcm = synthPcm(SCENE.slice(0, 1));
  const result = alignTurns([{ dialogueId: "D001" }], pcm);
  assert.equal(result.clips[0].alignmentStatus, "verified");
  assert.equal(result.clips[0].startMs, 0);
});

test("WAV helpers: wrap/parse round trip, slicing and duration", () => {
  const pcm = synthPcm([{ startMs: 0, endMs: 500, kind: "speech" }]);
  const wav = wrapPcm(pcm);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(pcmDurationMs(pcm), 500);
  const half = slicePcm(pcm, 100, 300);
  assert.equal(pcmDurationMs(half), 200);
  assert.ok(peakLevel(pcm) > 100);
});

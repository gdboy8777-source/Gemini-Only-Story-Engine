// Run with: node --test tests/
// Chronological story timeline assembly (Part 6 of the spec).
import test from "node:test";
import assert from "node:assert/strict";
import { assembleTimeline, combineSections } from "../src/lib/timeline.ts";
import { pcmDurationMs, SAMPLE_RATE, wrapPcm, parseWav } from "../src/lib/wav.ts";

function tone(ms, amplitude = 8000) {
  const n = Math.round((ms / 1000) * SAMPLE_RATE);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(amplitude * Math.sin(i / 5)), i * 2);
  return buf;
}

test("final story follows ORIGINAL story order, not character grouping", () => {
  // Same 9-turn sample: D001 N, D002 R, D003 K, D004 N, … passed in as reels
  // would produce them (grouped per character) — assembly must re-order.
  const clips = [
    { dialogueId: "D001", sequenceIndex: 1, characterName: "Narrator", pcm: tone(200) },
    { dialogueId: "D004", sequenceIndex: 4, characterName: "Narrator", pcm: tone(200) },
    { dialogueId: "D002", sequenceIndex: 2, characterName: "Rahim", pcm: tone(200) },
    { dialogueId: "D005", sequenceIndex: 5, characterName: "Rahim", pcm: tone(200) },
    { dialogueId: "D003", sequenceIndex: 3, characterName: "Karim", pcm: tone(200) },
    { dialogueId: "D006", sequenceIndex: 6, characterName: "Karim", pcm: tone(200) },
  ];
  const { placements } = assembleTimeline(clips, { defaultGapMs: 100 });
  assert.deepEqual(
    placements.map((p) => p.dialogueId),
    ["D001", "D002", "D003", "D004", "D005", "D006"],
  );
});

test("pauses: configurable base gap plus per-dialogue overrides", () => {
  const clips = [
    { dialogueId: "D001", sequenceIndex: 1, characterName: "A", pcm: tone(300), pauseAfterMs: 600 },
    { dialogueId: "D002", sequenceIndex: 2, characterName: "A", pcm: tone(300) },
    { dialogueId: "D003", sequenceIndex: 3, characterName: "A", pcm: tone(300) },
  ];
  const { placements, durationMs } = assembleTimeline(clips, { defaultGapMs: 100 });
  // D002 starts after D001 (300ms) + max(100, 600) = 900.
  assert.equal(placements[1].startMs, 900);
  // D003 starts after D002 ends (1200) + base 100.
  assert.equal(placements[2].startMs, 1300);
  assert.equal(durationMs, 1600);
  assert.equal(placements[0].gapAfterMs, 600);
});

test("muted clips are silenced but keep their timeline slot", () => {
  const clips = [
    { dialogueId: "D001", sequenceIndex: 1, characterName: "A", pcm: tone(300) },
    { dialogueId: "D002", sequenceIndex: 2, characterName: "A", pcm: tone(300), muted: true },
    { dialogueId: "D003", sequenceIndex: 3, characterName: "A", pcm: tone(300) },
  ];
  const { placements, pcm } = assembleTimeline(clips, { defaultGapMs: 50 });
  assert.equal(placements[1].muted, true);
  assert.equal(placements[2].startMs, 700); // 300 + 50 + 0 + 50
  // Spliced audio is one continuous mono PCM buffer at the pipeline rate.
  const wav = wrapPcm(pcm);
  const parsed = parseWav(wav);
  assert.equal(parsed.sampleRate, SAMPLE_RATE);
  assert.equal(parsed.channels, 1);
});

test("assembly is non-destructive: source PCM buffers are not modified", () => {
  const src = tone(200);
  const before = Buffer.from(src);
  assembleTimeline([{ dialogueId: "D1", sequenceIndex: 1, characterName: "A", pcm: src }], {});
  assert.ok(src.equals(before));
});

test("section combination preserves order and duration", () => {
  const a = tone(100);
  const b = tone(150);
  const combined = combineSections([a, b], 0, 3);
  assert.equal(pcmDurationMs(combined), 250);
});

// Run with: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { parseScript, uniqueSpeakers } from "../src/lib/parser.ts";
import { groupLines, splitLongText } from "../src/lib/grouping.ts";
import { mergeWavs, wrapPcm } from "../src/lib/wav.ts";

test("parser detects speakers, directions and narration", () => {
  const lines = parseScript("Mara (whispering): Hello there\nThe door creaked.\n# comment\nTobias: Hi");
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { speaker: "Mara", text: "Hello there", direction: "whispering" });
  assert.equal(lines[1].speaker, "Narrator");
  assert.deepEqual(uniqueSpeakers(lines), ["Mara", "Narrator", "Tobias"]);
});

test("parser treats long prefixes as narration", () => {
  const lines = parseScript("He turned around and said: hello");
  assert.equal(lines[0].speaker, "Narrator");
});

test("grouping merges same-speaker lines and caps at two speakers", () => {
  const lines = parseScript("A: one\nA: two\nB: three\nC: four");
  const groups = groupLines(lines, { maxChars: 1500, maxSpeakers: 2 });
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].speakers, ["A", "B"]);
  assert.deepEqual(groups[1].speakers, ["C"]);
  assert.ok(groups[0].text.includes("A: one"));
  assert.equal(groups[1].text, "four");
});

test("grouping respects the character budget", () => {
  const text = Array.from({ length: 40 }, (_, i) => `Sentence number ${i}.`).join(" ");
  const groups = groupLines([{ speaker: "Narrator", text }], { maxChars: 200, maxSpeakers: 2 });
  assert.ok(groups.length > 1);
  assert.ok(groups.every((g) => g.charCount <= 200));
  assert.ok(splitLongText("x".repeat(500), 100).every((c) => c.length <= 100));
});

test("wav helpers produce valid headers", () => {
  const wav = wrapPcm(Buffer.alloc(100));
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.length, 144);
  const merged = mergeWavs([wav, wav], 0.1);
  assert.equal(merged.readUInt32LE(40), 100 + 4800 + 100);
});

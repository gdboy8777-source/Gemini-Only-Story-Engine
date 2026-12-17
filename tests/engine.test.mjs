// Run with: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { parseScript, uniqueSpeakers, analyzeScript } from "../src/lib/parser.ts";
import { groupLines, splitLongText, contentKey } from "../src/lib/grouping.ts";
import { mergeWavs, wrapPcm, readPcm, normalizePeak } from "../src/lib/wav.ts";
import {
  buildStructuredBody,
  buildLegacyBody,
  buildTurns,
  describeHttpError,
  extractPcm,
  usesStructuredTurns,
  voiceSignature,
} from "../src/lib/tts-request.ts";
import { pickVoice } from "../src/lib/voices.ts";

test("parser detects speakers, directions and narration", () => {
  const lines = parseScript("Mara (whispering): Hello there\nThe door creaked.\n# comment\nTobias: Hi");
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { speaker: "Mara", text: "Hello there", direction: "whispering" });
  assert.equal(lines[1].speaker, "Narrator");
  assert.deepEqual(uniqueSpeakers(lines), ["Mara", "Narrator", "Tobias"]);
});

test("parser treats long prefixes and headings as narration", () => {
  assert.equal(parseScript("He turned around and said: hello")[0].speaker, "Narrator");
  const [h] = parseScript("Chapter 1: The storm");
  assert.equal(h.speaker, "Narrator");
  assert.equal(h.text, "Chapter 1: The storm");
});

test("parser supports Bengali names, fullwidth colon, markdown bold and one spelling per speaker", () => {
  const bn = parseScript("মারা (ফিসফিস করে): তুমি কি শুনেছ?\nটোবিয়াস: ওটা বাতাস।");
  assert.equal(bn[0].speaker, "মারা");
  assert.equal(bn[0].direction, "ফিসফিস করে");
  assert.equal(bn[1].speaker, "টোবিয়াস");
  const mixed = parseScript("Mara: one\nmara: two\nMARA：three\n**Tobias**: hi\n**Kai:** yo");
  assert.deepEqual(uniqueSpeakers(mixed), ["Mara", "Tobias", "Kai"]);
  assert.equal(mixed[2].text, "three");
});

test("analyzeScript counts words and speakers", () => {
  const s = analyzeScript(parseScript("A: one two three\nB: four five"));
  assert.equal(s.words, 5);
  assert.equal(s.speakers, 2);
  assert.ok(s.seconds > 0);
});

test("grouping merges same-speaker lines and caps at two speakers", () => {
  const groups = groupLines(parseScript("A: one\nA: two\nB: three\nC: four"), { maxChars: 1500, maxSpeakers: 2 });
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].speakers, ["A", "B"]);
  assert.deepEqual(groups[1].speakers, ["C"]);
  assert.ok(groups[0].text.includes("A: one"));
  assert.equal(groups[0].lines.length, 3);
  assert.equal(groups[1].text, "four");
});

test("grouping respects the budget, Bengali danda and speaker spelling", () => {
  const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i}.`).join(" ");
  const groups = groupLines([{ speaker: "Narrator", text: long }], { maxChars: 200, maxSpeakers: 2 });
  assert.ok(groups.length > 1);
  assert.ok(groups.every((g) => g.charCount <= 200));
  const bn = splitLongText(Array.from({ length: 30 }, (_, i) => `এটি একটি বাক্য নম্বর ${i}।`).join(" "), 120);
  assert.ok(bn.length > 1 && bn.every((c) => c.endsWith("।")));
  const g = groupLines([{ speaker: "Mara", text: "hi" }, { speaker: "mara", text: "again" }, { speaker: "Tobias", text: "yo" }]);
  assert.equal(g.length, 1);
  assert.ok(!g[0].text.includes("mara:"));
});

test("wav helpers wrap, merge, read through extra chunks and normalize", () => {
  const wav = wrapPcm(Buffer.alloc(100));
  assert.equal(wav.length, 144);
  assert.equal(readPcm(wav).length, 100);
  assert.equal(mergeWavs([wav, wav], 0.1).length, 44 + 100 + 4800 + 100);
  const list = Buffer.concat([Buffer.from("LIST"), Buffer.from([4, 0, 0, 0]), Buffer.from([9, 9, 9, 9])]);
  const withList = Buffer.concat([wav.subarray(0, 36), list, wav.subarray(36)]);
  assert.equal(readPcm(withList).length, 100);
  const pcm = Buffer.alloc(4);
  pcm.writeInt16LE(8000, 0);
  pcm.writeInt16LE(-4000, 2);
  const n = normalizePeak(pcm, -1);
  assert.ok(n.readInt16LE(0) > 29000 && n.readInt16LE(0) < 29300);
});

test("Gemini 3.8 uses structured turns; older models use a text prompt", () => {
  assert.equal(usesStructuredTurns("gemini-3.8-flash-tts"), true);
  assert.equal(usesStructuredTurns("gemini-4-future-tts"), true);
  assert.equal(usesStructuredTurns("gemini-3.1-flash-tts-preview"), false);
  assert.equal(usesStructuredTurns("gemini-2.5-flash-preview-tts"), false);

  const lib = [{ name: "Mara", voice: "Leda", style: "warm" }, { name: "Tobias", voice: "Puck", style: null }];
  const group = groupLines(parseScript("Mara (whispering): hi\nMara (whispering): there\nTobias: hello"))[0];
  const turns = buildTurns(group.speakers, group.text, group.lines, lib);
  assert.equal(turns.length, 2);
  assert.equal(turns[0].text, "hi\nthere");
  assert.equal(turns[0].style, "warm, whispering");
  const body = JSON.stringify(buildStructuredBody(turns, [{ speaker: "Mara", voice: "Leda" }, { speaker: "Tobias", voice: "Puck" }]));
  assert.ok(body.includes('"speech_metadata":{"speaker":"Mara","style":"warm, whispering"}'));
  assert.ok(body.includes("multiSpeakerVoiceConfig") && !body.includes("prebuiltVoiceConfig"));
  const legacy = JSON.stringify(buildLegacyBody("hello", [{ speaker: "A", voice: "Kore" }]));
  assert.ok(legacy.includes('"voiceName":"Kore"'));
  assert.notEqual(voiceSignature(["Mara"], lib), voiceSignature(["Mara"], [{ name: "Mara", voice: "Kore", style: null }]));
});

test("responses: WAV and raw PCM are accepted, errors are explained", () => {
  const decode = (b) => Buffer.from(b, "base64");
  const pcm = Buffer.from([1, 0, 2, 0]);
  const respond = (buf) => ({ candidates: [{ content: { parts: [{ inlineData: { data: buf.toString("base64") } }] } }] });
  assert.deepEqual(extractPcm(respond(wrapPcm(pcm)), decode, readPcm), pcm);
  assert.deepEqual(extractPcm(respond(pcm), decode, readPcm), pcm);
  assert.throws(() => extractPcm({ candidates: [{ finishReason: "OTHER" }] }, decode, readPcm), (e) => e.retryable === true);

  const limited = describeHttpError(429, '{"error":{"message":"slow","status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"34s"}]}}');
  assert.equal(limited.retryable, true);
  assert.equal(limited.retryAfterMs, 34000);
  assert.equal(describeHttpError(429, "Quota exceeded PerDay").fatal, true);
  const bad = describeHttpError(400, '{"error":{"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}');
  assert.equal(bad.fatal, true);
  assert.equal(describeHttpError(503, "busy").retryable, true);
});

test("voices are distinct and the narrator keeps Charon", () => {
  assert.equal(pickVoice(0, "Narrator"), "Charon");
  const used = new Set();
  for (let i = 0; i < 8; i++) used.add(pickVoice(i, `C${i}`, used));
  assert.equal(used.size, 8);
  assert.equal(contentKey(["A"], "x"), "A\u001fx");
});

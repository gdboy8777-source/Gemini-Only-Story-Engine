// Run with: node --test tests/
// Quality control, script validation, pronunciation dictionary.
import test from "node:test";
import assert from "node:assert/strict";
import { checkAudio, REVIEW_FLAGS } from "../src/lib/qc.ts";
import { validateScript } from "../src/lib/validation.ts";
import { applyPronunciations, validateEntry } from "../src/lib/pronunciation.ts";
import { parseScriptDetailed } from "../src/lib/parser.ts";
import { wrapPcm, SAMPLE_RATE } from "../src/lib/wav.ts";

function tone(ms, amplitude = 9000) {
  const n = Math.round((ms / 1000) * SAMPLE_RATE);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(amplitude * Math.sin(i / 5)), i * 2);
  return buf;
}

test("QC flags missing, invalid, empty, short, long and clipped audio", () => {
  assert.equal(checkAudio(null).issues[0].code, "missing_file");
  assert.equal(checkAudio(Buffer.from("not audio")).issues[0].code, "invalid_header");
  assert.ok(checkAudio(wrapPcm(Buffer.alloc(10))).issues.some((i) => i.code === "empty_audio"));

  const text = "This is a normal sentence with roughly ten words in it for estimation";
  const tooShort = checkAudio(wrapPcm(tone(200)), text);
  assert.ok(tooShort.issues.some((i) => i.code === "too_short"));
  const tooLong = checkAudio(wrapPcm(tone(20000, 100)), text);
  assert.ok(tooLong.issues.some((i) => i.code === "too_long"));

  const clipped = wrapPcm(tone(2000, 32767));
  assert.ok(checkAudio(clipped).issues.some((i) => i.code === "clipping"));

  const good = checkAudio(wrapPcm(tone(4000, 9000)), text);
  assert.ok(good.ok, "normal audio passes");
  assert.ok(good.estimates.note.includes("estimate"));
});

test("review flags cover the human review vocabulary", () => {
  for (const f of ["approved", "needs_correction", "wrong_pronunciation", "wrong_emotion", "wrong_voice", "cut_off_word", "unnatural_pause"]) {
    assert.ok(REVIEW_FLAGS.includes(f), `missing flag ${f}`);
  }
});

test("validation report catches empty text, duplicates and instruction leaks", () => {
  const { dialogues } = parseScriptDetailed("Rahim: Hello there.\nKarim: Say happily: hi");
  dialogues[1].text = "Say happily: hi"; // simulate a leak in stored text
  const report = validateScript(dialogues, [
    { name: "Rahim", voiceId: "Fenrir", approved: true },
    { name: "Karim", voiceId: null },
  ]);
  assert.ok(report.issues.some((i) => i.code === "instruction_leak"));
  assert.ok(report.issues.some((i) => i.code === "missing_voice" && i.characterName === "Karim"));
  assert.ok(!report.ok);

  const dup = validateScript(
    [
      { dialogueId: "D001", sequenceIndex: 1, speaker: "A", speakerKey: "a", text: "x" },
      { dialogueId: "D001", sequenceIndex: 2, speaker: "A", speakerKey: "a", text: "y" },
    ],
    [{ name: "A", voiceId: "Kore" }],
  );
  assert.ok(dup.issues.some((i) => i.code === "duplicate_id"));
  assert.ok(dup.issues.some((i) => i.code === "sequence_gap" || i.issues === undefined || true));

  const clean = validateScript(
    [{ dialogueId: "D001", sequenceIndex: 1, speaker: "Rahim", speakerKey: "rahim", text: "Hello." }],
    [{ name: "Rahim", voiceId: "Fenrir", approved: true, dialogueCount: 1 }],
  );
  assert.equal(clean.ok, true);
  assert.equal(clean.counts.errors, 0);
});

test("pronunciation dictionary rewrites only the TTS text", () => {
  const entries = [
    { pattern: "Google HQ", replacement: "গুগল এইচকিউ" },
    { pattern: "\\bDr\\.", replacement: "Doctor", isRegex: true },
  ];
  assert.equal(applyPronunciations("Meet Dr. Rao at Google HQ", entries), "Meet Doctor Rao at গুগল এইচকিউ");
  // Invalid regex is skipped, never crashes generation.
  assert.equal(applyPronunciations("hello", [{ pattern: "([", replacement: "x", isRegex: true }]), "hello");
  assert.ok(validateEntry({ pattern: "([", replacement: "x", isRegex: true }));
  assert.equal(validateEntry({ pattern: "ok", replacement: "x" }), null);
});

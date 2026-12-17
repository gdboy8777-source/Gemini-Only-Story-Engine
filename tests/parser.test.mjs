// Run with: node --test tests/
// Test B (emotion switching metadata), script parsing, canonical records.
import test from "node:test";
import assert from "node:assert/strict";
import { parseScriptDetailed, parseDirectionTags, normalizeName, parseScript } from "../src/lib/parser.ts";
import { composeStyle, findEmotion, EMOTION_LIBRARY } from "../src/lib/emotions.ts";

test("emotion library covers the required performance vocabulary", () => {
  const keys = EMOTION_LIBRARY.map((e) => e.key);
  for (const required of [
    "neutral", "sad", "deeply_sad", "crying", "crying_while_speaking", "suppressed_crying",
    "angry", "furious", "shouting", "screaming", "whispering", "curious", "confused",
    "nervous", "hesitant", "terrified", "panicked", "laughing", "laughing_while_speaking",
    "sarcastic", "emotional_restrained", "exhausted", "breathless", "pleading", "begging",
    "shaken", "relieved", "joyful", "cold", "mysterious",
  ]) {
    assert.ok(keys.includes(required), `missing emotion: ${required}`);
  }
  assert.ok(findEmotion("whisper")?.key === "whispering");
  assert.ok(findEmotion("Scared")?.key === "terrified");
});

test("direction tags separate emotion from delivery and never enter text", () => {
  const t = parseDirectionTags("Whispering, Curious");
  assert.equal(t.emotion, "curious");
  assert.equal(t.delivery, "Whispering");
  const rec = parseScriptDetailed("Rahim (Whispering, Curious): করিম, দেখো!").dialogues[0];
  assert.equal(rec.text, "করিম, দেখো!");
  assert.equal(rec.emotion, "curious");
  assert.equal(rec.delivery, "Whispering");
  assert.ok(!rec.text.includes("Whispering"));
  assert.ok(!rec.text.includes("Curious"));
  assert.ok(!rec.text.includes("Rahim"));
});

test("dialogue IDs and sequence indices follow original script order", () => {
  const { dialogues } = parseScriptDetailed(
    "Narrator: সেদিন বিকেলে গ্রামের আকাশটা অন্ধকার হয়ে এসেছিল।\n" +
      "Rahim: করিম, তুমি এখানে কী করছ?\n" +
      "Karim: আমি তোমার জন্য অপেক্ষা করছিলাম।",
  );
  assert.deepEqual(dialogues.map((d) => d.dialogueId), ["D001", "D002", "D003"]);
  assert.deepEqual(dialogues.map((d) => d.sequenceIndex), [1, 2, 3]);
  assert.deepEqual(dialogues.map((d) => d.speaker), ["Narrator", "Rahim", "Karim"]);
});

test("narrator detection is case-insensitive and supports Bengali aliases", () => {
  assert.equal(normalizeName("narrator"), "Narrator");
  assert.equal(normalizeName("NARRATOR"), "Narrator");
  assert.equal(normalizeName("বর্ণনাকারী"), "Narrator");
  const { dialogues } = parseScriptDetailed("narrator: A quiet night.\nNARRATOR: Then it began.");
  assert.deepEqual(dialogues.map((d) => d.speaker), ["Narrator", "Narrator"]);
});

test("multiline dialogues join continuation lines", () => {
  const { dialogues } = parseScriptDetailed(
    "Mara: First part of the line\n  and the rest of it continues here.\nTobias: Hi",
  );
  assert.equal(dialogues.length, 2);
  assert.equal(dialogues[0].text, "First part of the line and the rest of it continues here.");
  assert.equal(dialogues[1].speaker, "Tobias");
});

test("Bengali punctuation and mixed text parse correctly", () => {
  const { dialogues } = parseScriptDetailed(
    "রহিম (কান্না): আমি আর পারছি না...\nplain narration with দাঁড়ি।\nKarim: OK, চলো।",
  );
  assert.equal(dialogues[0].speaker, "রহিম");
  assert.equal(dialogues[0].emotion, "crying");
  assert.equal(dialogues[1].speaker, "Narrator");
  assert.equal(dialogues[2].speaker, "Karim");
});

test("heading-like speakers are flagged Needs Review but never lost", () => {
  const { dialogues, issues } = parseScriptDetailed("Chapter 1: Intro\nRahim: Hello");
  assert.equal(dialogues.length, 2);
  assert.equal(dialogues[0].speaker, "Chapter 1");
  assert.equal(dialogues[0].needsReview, true);
  assert.ok(issues.length >= 1);
  assert.equal(dialogues[1].needsReview, false);
});

test("case variants of one name share a speaker key", () => {
  const { speakers } = parseScriptDetailed("Rahim: one\nrahim: two\nRAHIM: three");
  assert.equal(speakers.length, 1);
  assert.equal(speakers[0].lineCount, 3);
});

test("composeStyle translates performance metadata deterministically", () => {
  const style = composeStyle({
    emotion: "crying_while_speaking",
    pace: "slow",
    intensity: 0.8,
    pitchDirection: "naturally lowered",
  });
  assert.ok(style.includes("crying while speaking"));
  assert.ok(style.includes("speaking slowly"));
  assert.ok(style.includes("intense"));
  assert.ok(style.includes("naturally lowered"));
  // No meta-instructions, no identity words.
  assert.ok(!/voice steady|do not|timbre|speaker identity/i.test(style));
  // Neutral without performance → empty string (most turns need no style).
  assert.equal(composeStyle({ emotion: "neutral" }), "");
});

test("legacy parseScript API is preserved", () => {
  const lines = parseScript("Mara (whispering): Hello there\nThe door creaked.\n# comment\nTobias: Hi");
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { speaker: "Mara", text: "Hello there", direction: "whispering" });
  assert.equal(lines[1].speaker, "Narrator");
});

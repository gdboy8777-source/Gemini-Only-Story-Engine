// Run with: node --test tests/
// Test A (original chronological story → three character reels),
// Test H (long story → safe batching), master reel engine behaviour.
import test from "node:test";
import assert from "node:assert/strict";
import { parseScriptDetailed } from "../src/lib/parser.ts";
import {
  buildReelTurns,
  planCharacterReel,
  planSections,
  sectionRequestSpec,
  sectionCacheKey,
  estimateSpeechMs,
} from "../src/lib/reels.ts";
import { buildRequestBody, isStructuredModel } from "../src/lib/gemini.ts";
import { canonicalJson, requestHash } from "../src/lib/jobs.ts";

const SAMPLE = `সেদিন বিকেলে গ্রামের আকাশটা অন্ধকার হয়ে এসেছিল।
Rahim: করিম, তুমি এখানে কী করছ?
Karim: আমি তোমার জন্য অপেক্ষা করছিলাম।
রহিম কথাটা শুনে কিছুক্ষণ চুপ করে রইল।
Rahim: তুমি আমাকে আগে বলোনি কেন?
Karim: আমি ভয়ে কাউকে কিছু বলতে পারিনি।
হঠাৎ দূরে একটা অদ্ভুত শব্দ শোনা গেল।
Rahim: করিম! পালাও!
Karim (laughing while speaking): হাহাহা! তুমি এত ভয় পেয়ে গেলে?`;

function profileFor(name) {
  return {
    characterId: name.toLowerCase(),
    characterName: name,
    voiceProvider: "gemini",
    voiceId: name === "Narrator" ? "Charon" : name === "Rahim" ? "Fenrir" : "Puck",
    modelId: "gemini-3.8-flash-tts",
    language: "bn",
    locked: true,
    approved: true,
  };
}

function groupBySpeaker(dialogues) {
  const map = new Map();
  for (const d of dialogues) {
    if (!map.has(d.speakerKey)) map.set(d.speakerKey, []);
    map.get(d.speakerKey).push(d);
  }
  return map;
}

test("Test A: one reel per character, each in original dialogue order", () => {
  const { dialogues } = parseScriptDetailed(SAMPLE);
  assert.equal(dialogues.length, 9);
  const bySpeaker = groupBySpeaker(dialogues);
  assert.equal(bySpeaker.size, 3);

  const expected = {
    narrator: ["D001", "D004", "D007"],
    rahim: ["D002", "D005", "D008"],
    karim: ["D003", "D006", "D009"],
  };
  for (const [key, ids] of Object.entries(expected)) {
    const turns = buildReelTurns(bySpeaker.get(key), profileFor(key));
    // Original character order — NOT alphabetical, NOT by emotion, NOT by time.
    assert.deepEqual(turns.map((t) => t.dialogueId), ids);
  }
});

test("per-turn emotion metadata survives inside one character reel", () => {
  const script = `Rahim (curious, whispering): করিম, দেখো!
Rahim (angry, loud): তুমি আমাকে আগে বলোনি কেন?
Rahim (terrified, shouting): করিম! পালাও!
Rahim (sad, crying while speaking): আমি আর পারছি না...
Rahim (relieved, laughing): ঠিক আছে তাহলে।`;
  const { dialogues } = parseScriptDetailed(script);
  const turns = buildReelTurns(dialogues, profileFor("Rahim"));
  assert.equal(turns.length, 5);
  const styles = turns.map((t) => t.style);
  assert.ok(styles[0].includes("curious") && styles[0].includes("whisper"));
  assert.ok(styles[1].includes("angry"));
  assert.ok(styles[2].includes("terrified") || styles[2].includes("frightened"));
  assert.ok(styles[3].includes("crying"));
  assert.ok(styles[4].includes("relieved") || styles[4].includes("easing"));
  // Identity is never part of style (it lives in the voice config).
  for (const s of styles) assert.ok(!/rahim/i.test(s));
});

test("section request: one voice config, one part per turn, no labels in text", () => {
  const { dialogues } = parseScriptDetailed(SAMPLE);
  const plan = planCharacterReel(dialogues.filter((d) => d.speakerKey === "rahim"), profileFor("Rahim"));
  assert.equal(plan.sections.length, 1);
  const spec = sectionRequestSpec(plan, plan.sections[0]);
  assert.ok(isStructuredModel(spec.model));
  assert.equal(spec.voice, "Fenrir");
  assert.equal(spec.multiSpeaker, undefined);
  assert.equal(spec.parts.length, 3);
  for (const part of spec.parts) {
    assert.ok(!/^\s*rahim\s*:/i.test(part.text), "speaker label leaked into text");
    assert.ok(!part.text.includes("D00"));
  }
  const body = buildRequestBody(spec);
  const parts = body.contents[0].parts;
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => typeof p.speechMetadata === "object"));
  // style lives in metadata only
  assert.ok(!parts.some((p) => /\[.*\]/.test(p.text)));

  // Karim's reel carries per-turn style in speechMetadata (D009 has a style).
  const karimPlan = planCharacterReel(dialogues.filter((d) => d.speakerKey === "karim"), profileFor("Karim"));
  const karimBody = buildRequestBody(sectionRequestSpec(karimPlan, karimPlan.sections[0]));
  const karimParts = karimBody.contents[0].parts;
  assert.ok(karimParts.some((p) => p.speechMetadata.style), "per-turn style must reach speechMetadata");
  assert.ok(!karimParts.some((p) => /laugh/i.test(p.text)), "style must not leak into spoken text");
});

test("Test H: long reels split at dialogue boundaries only, minimal sections", () => {
  const lines = [];
  for (let i = 0; i < 200; i++) {
    lines.push(`Rahim: Sentence number ${i} with a reasonable amount of spoken text to push the size up.`);
  }
  const { dialogues } = parseScriptDetailed(lines.join("\n"));
  const plan = planCharacterReel(dialogues, profileFor("Rahim"), {
    maxCharsPerSection: 2000,
    maxTurnsPerSection: 40,
  });
  assert.ok(plan.sections.length > 1);
  // No dialogue is lost or duplicated.
  const allIds = plan.sections.flatMap((s) => s.turns.map((t) => t.dialogueId));
  assert.equal(allIds.length, 200);
  assert.deepEqual(allIds, dialogues.map((d) => d.dialogueId));
  // Sections are contiguous and ordered.
  for (const s of plan.sections) {
    assert.ok(s.turns.length <= 40);
    assert.ok(s.charCount <= 2000 + 200); // budget + at most one oversize turn
  }
  // Section labels reference dialogue ranges.
  assert.match(plan.sections[0].label, /^D\d+–D\d+$/);
});

test("a single oversized dialogue becomes its own section (never split)", () => {
  const huge = "word ".repeat(1200); // > budget
  const { dialogues } = parseScriptDetailed(`Rahim: ${huge}\nRahim: short line`);
  const plan = planCharacterReel(dialogues, profileFor("Rahim"), {
    maxCharsPerSection: 500,
    maxTurnsPerSection: 40,
  });
  assert.equal(plan.sections.length, 2);
  assert.equal(plan.sections[0].turns[0].dialogueId, "D001");
  assert.equal(plan.sections[1].turns[0].dialogueId, "D002");
});

test("idempotency: identical content hashes identically, changes invalidate", () => {
  const { dialogues } = parseScriptDetailed(SAMPLE);
  const plan = planCharacterReel(dialogues.filter((d) => d.speakerKey === "karim"), profileFor("Karim"));
  const key1 = sectionCacheKey(plan, plan.sections[0], { format: "AUDIO_WAV" });
  const key2 = sectionCacheKey(plan, plan.sections[0], { format: "AUDIO_WAV" });
  assert.equal(key1, key2);
  const plan2 = planCharacterReel(
    dialogues.filter((d) => d.speakerKey === "karim"),
    { ...profileFor("Karim"), voiceId: "Kore" },
  );
  assert.notEqual(sectionCacheKey(plan2, plan2.sections[0], { format: "AUDIO_WAV" }), key1);
  // canonical JSON is key-order independent
  assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
  assert.equal(requestHash({ x: 1 }).length, 64);
});

test("pronunciation overrides change tts text but never the original", () => {
  const { dialogues } = parseScriptDetailed("Rahim: Meet me at Google HQ tomorrow.");
  const turns = buildReelTurns(dialogues, profileFor("Rahim"), [
    { pattern: "Google HQ", replacement: "গুগল এইচকিউ" },
  ]);
  assert.equal(turns[0].originalText, "Meet me at Google HQ tomorrow.");
  assert.equal(turns[0].ttsText, "Meet me at গুগল এইচকিউ tomorrow.");
});

test("duration estimation is labelled and non-zero", () => {
  const ms = estimateSpeechMs("এটি একটি পরীক্ষা।");
  assert.ok(ms > 0);
});

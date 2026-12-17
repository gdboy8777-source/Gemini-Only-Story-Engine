import test from "node:test";
import assert from "node:assert/strict";
import { autoPickVoice, GEMINI_VOICES, pickVoice, isAcceptableVoiceId } from "../src/lib/voices.ts";

test("prebuilt catalog: 30 voices, every one has a gender", () => {
  assert.equal(GEMINI_VOICES.length, 30);
  for (const v of GEMINI_VOICES) {
    assert.ok(["female", "male", "neutral"].includes(v.gender), `${v.name} gender`);
    assert.ok(v.description.length > 0);
  }
});

test("autoPickVoice gives distinct voices and alternates gender", () => {
  const taken = new Set();
  const picks = [];
  for (let i = 0; i < 6; i++) picks.push(autoPickVoice(taken, i));
  assert.equal(new Set(picks).size, 6, "six distinct voices for six characters");
  const byName = Object.fromEntries(GEMINI_VOICES.map((v) => [v.name, v.gender]));
  assert.equal(byName[picks[0]], "female");
  assert.equal(byName[picks[1]], "male");
  assert.equal(byName[picks[2]], "female");
  assert.equal(byName[picks[3]], "male");
});

test("autoPickVoice never steals a taken voice", () => {
  const taken = new Set(["Zephyr", "Puck"]);
  const v = autoPickVoice(taken, 0);
  assert.ok(!["Zephyr", "Puck"].includes(v));
  assert.ok(taken.has(v), "the chosen voice is added to taken");
});

test("autoPickVoice survives an exhausted catalog", () => {
  const taken = new Set(GEMINI_VOICES.map((v) => v.name));
  const v = autoPickVoice(taken, 42);
  assert.ok(typeof v === "string" && v.length > 0);
});

test("pickVoice keeps narrator identity and rotates the pool", () => {
  assert.equal(pickVoice(0, "Narrator"), "Charon");
  assert.equal(pickVoice(0, "Rahim"), pickVoice(0, "Rahim"));
  assert.notEqual(pickVoice(0, "Rahim"), pickVoice(1, "Rahim"));
});

test("isAcceptableVoiceId accepts prebuilt names and custom ids", () => {
  assert.ok(isAcceptableVoiceId("Kore"));
  assert.ok(isAcceptableVoiceId("voice_abc-123"));
  assert.ok(isAcceptableVoiceId("voicekey_xyz"));
  assert.ok(!isAcceptableVoiceId("not a voice"));
});

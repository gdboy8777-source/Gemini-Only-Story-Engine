// Run with: node --test tests/
// Test E (API failures): 429 / 500 / 503 / timeout / invalid request /
// missing audio / invalid audio — each with the correct recovery behaviour.
import test from "node:test";
import assert from "node:assert/strict";
import { synthesize, buildRequestBody } from "../src/lib/gemini.ts";
import { classifyHttpStatus, classifyError, parseRetryAfter, computeBackoff, requestHash, canonicalJson, TtsError } from "../src/lib/jobs.ts";
import { wrapPcm, parseWav } from "../src/lib/wav.ts";

const SPEC = {
  provider: "gemini",
  model: "gemini-3.8-flash-tts",
  voice: "Kore",
  parts: [{ text: "Hello world.", style: "cheerful" }],
  responseFormat: "AUDIO_WAV",
};

function wavPayload() {
  return wrapPcm(Buffer.alloc(2400, 100)).toString("base64");
}

function jsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function audioBody(dataB64) {
  return {
    candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: dataB64 } }] } }],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 100, totalTokenCount: 105 },
  };
}

const noSleep = async () => {};

test("happy path: WAV response is normalised to PCM with usage metadata", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return jsonResponse(200, audioBody(wavPayload()));
  };
  const result = await synthesize(SPEC, { apiKey: "k", fetchImpl, sleep: noSleep });
  assert.equal(calls, 1);
  assert.ok(result.pcm.length > 0);
  assert.equal(parseWav(result.raw).channels, 1);
  assert.equal(result.usageMetadata.promptTokenCount, 5);
});

test("429 honours Retry-After and eventually succeeds", async () => {
  let calls = 0;
  const delays = [];
  const fetchImpl = async () => {
    calls++;
    if (calls < 3) return jsonResponse(429, { error: { message: "rate limited" } }, { "retry-after": "0" });
    return jsonResponse(200, audioBody(wavPayload()));
  };
  const result = await synthesize(SPEC, {
    apiKey: "k",
    fetchImpl,
    sleep: async (ms) => {
      delays.push(ms);
    },
    maxAttempts: 4,
  });
  assert.equal(calls, 3);
  assert.ok(result.pcm.length > 0);
  assert.ok(delays.length >= 2);
});

test("500/503 retry with backoff and throw after max attempts", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return jsonResponse(calls % 2 ? 500 : 503, { error: "boom" });
  };
  await assert.rejects(
    () => synthesize(SPEC, { apiKey: "k", fetchImpl, sleep: noSleep, maxAttempts: 3 }),
    (e) => e instanceof TtsError && e.kind === "server",
  );
  assert.equal(calls, 3);
});

test("timeout is retried and classified", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    const err = new Error("The operation was aborted");
    err.name = "AbortError";
    throw err;
  };
  await assert.rejects(
    () => synthesize(SPEC, { apiKey: "k", fetchImpl, sleep: noSleep, maxAttempts: 3 }),
    (e) => e instanceof TtsError && e.kind === "timeout",
  );
  assert.equal(calls, 3);
});

test("400 invalid request is NOT retried", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return jsonResponse(400, { error: { message: "INVALID_ARGUMENT speechConfig" } });
  };
  await assert.rejects(
    () => synthesize(SPEC, { apiKey: "k", fetchImpl, sleep: noSleep, maxAttempts: 4 }),
    (e) => e instanceof TtsError && e.kind === "bad_request",
  );
  assert.equal(calls, 1);
});

test("401/403 auth problems are NOT retried", async () => {
  for (const status of [401, 403]) {
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      return jsonResponse(status, { error: "denied" });
    };
    await assert.rejects(
      () => synthesize(SPEC, { apiKey: "k", fetchImpl, sleep: noSleep, maxAttempts: 4 }),
      (e) => e instanceof TtsError && e.kind === "auth",
    );
    assert.equal(calls, 1);
  }
});

test("404 model/endpoint problem is NOT retried", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return jsonResponse(404, { error: "model not found" });
  };
  await assert.rejects(
    () => synthesize(SPEC, { apiKey: "k", fetchImpl, sleep: noSleep, maxAttempts: 4 }),
    (e) => e instanceof TtsError && e.kind === "not_found",
  );
  assert.equal(calls, 1);
});

test("HTTP 200 without audio is an incomplete generation, not success", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return jsonResponse(200, { candidates: [{ content: { parts: [{ text: "no audio here" }] } }] });
  };
  await assert.rejects(
    () => synthesize(SPEC, { apiKey: "k", fetchImpl, sleep: noSleep, maxAttempts: 3 }),
    (e) => e instanceof TtsError && e.kind === "empty_audio",
  );
  assert.equal(calls, 2, "empty audio gets at most one extra attempt");
});

test("invalid audio data is rejected with a meaningful error", async () => {
  const fake = Buffer.from("this is definitely not audio at all, just text").toString("base64");
  const fetchImpl = async () => jsonResponse(200, audioBody(fake));
  await assert.rejects(
    () => synthesize(SPEC, { apiKey: "k", fetchImpl, sleep: noSleep, maxAttempts: 2 }),
    (e) => e instanceof TtsError && e.kind === "invalid_audio",
  );
});

test("missing API key fails fast with an auth error", async () => {
  const old = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  await assert.rejects(
    () => synthesize(SPEC, { fetchImpl: async () => jsonResponse(200, {}), sleep: noSleep }),
    (e) => e instanceof TtsError && e.kind === "auth",
  );
  if (old !== undefined) process.env.GEMINI_API_KEY = old;
});

test("error classification and backoff behave per policy", () => {
  assert.equal(classifyHttpStatus(429).retryable, true);
  assert.equal(classifyHttpStatus(429, "2").retryAfterMs, 2000);
  assert.equal(classifyHttpStatus(400).retryable, false);
  assert.equal(classifyHttpStatus(503).retryable, true);
  assert.equal(parseRetryAfter("5"), 5000);
  assert.equal(parseRetryAfter("garbage"), undefined);
  const b1 = computeBackoff(1);
  assert.ok(b1 >= 2000 && b1 <= 2600);
  assert.equal(computeBackoff(5, 1500), 1500); // provider hint wins
  const classified = classifyError(Object.assign(new Error("fetch failed"), { name: "Error" }));
  assert.equal(classified.kind, "network");
  assert.equal(classified.retryable, true);
});

test("request bodies: structured 3.8 style vs legacy text fallback", () => {
  const body = buildRequestBody(SPEC);
  const parts = body.contents[0].parts;
  assert.equal(parts[0].text, "Hello world.");
  assert.deepEqual(parts[0].speechMetadata, { style: "cheerful" });
  assert.equal(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Kore");
  assert.equal(body.generationConfig.responseFormat.audio.mimeType, "AUDIO_WAV");

  const legacy = buildRequestBody({ ...SPEC, model: "gemini-2.5-flash-preview-tts", parts: [
    { text: "Hi.", style: "sad", speaker: "A" },
    { text: "Hello.", style: "happy", speaker: "B" },
  ], multiSpeaker: [
    { speaker: "A", voice: "Kore" },
    { speaker: "B", voice: "Puck" },
  ] });
  assert.equal(legacy.contents[0].parts.length, 1, "legacy model gets one text block");
  assert.ok(legacy.contents[0].parts[0].text.includes("A: [sad] Hi."));
  assert.ok(legacy.generationConfig.speechConfig.multiSpeakerVoiceConfig);
});

test("request identity is deterministic and content-sensitive", () => {
  const a = requestHash({ model: "m", voice: "Kore", turns: [{ id: "D001", text: "x" }] });
  const b = requestHash({ turns: [{ text: "x", id: "D001" }], voice: "Kore", model: "m" });
  assert.equal(a, b);
  const c = requestHash({ model: "m", voice: "Kore", turns: [{ id: "D001", text: "y" }] });
  assert.notEqual(a, c);
  assert.equal(canonicalJson([1, { b: 2, a: 1 }]), canonicalJson([1, { a: 1, b: 2 }]));
});

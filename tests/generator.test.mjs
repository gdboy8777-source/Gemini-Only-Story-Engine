// Run with: node --test tests/
// Test C (selective regeneration), Test D (segmentation recovery without TTS),
// Test F (restart/idempotency) at the orchestration level, with an injected
// fake provider (the app itself never uses fake audio).
import test from "node:test";
import assert from "node:assert/strict";
import { generateSection, recoverInterrupted, jobKeyFor } from "../src/lib/generator.ts";
import { TtsError } from "../src/lib/jobs.ts";
import { wrapPcm, pcmDurationMs, parseWav } from "../src/lib/wav.ts";
import { alignTurns, extractClip } from "../src/lib/alignment.ts";
import { combineSections } from "../src/lib/timeline.ts";

function makeStore() {
  const cache = new Map();
  const files = new Map();
  const jobs = new Map();
  const sections = new Map();
  const usage = [];
  let staleReset = 0;
  return {
    cache,
    files,
    jobs,
    sections,
    usage,
    async findCached(hash) {
      return cache.get(hash) ?? null;
    },
    async storeCache(hash, rec) {
      cache.set(hash, rec);
    },
    async bumpCacheHit(hash) {
      const rec = cache.get(hash);
      if (rec) rec.hits = (rec.hits ?? 0) + 1;
    },
    async saveFile(storyId, relPath, data) {
      files.set(relPath, Buffer.from(data));
      return { file: relPath, hash: "h", bytes: data.length };
    },
    async upsertJob(jobKey, fields) {
      jobs.set(jobKey, { ...(jobs.get(jobKey) ?? {}), ...fields });
    },
    async recordUsage(row) {
      usage.push(row);
    },
    async setSectionState(reelKey, sectionIndex, fields) {
      const key = `${reelKey}#${sectionIndex}`;
      sections.set(key, { ...(sections.get(key) ?? {}), ...fields });
    },
    async resetStaleGenerations() {
      staleReset += 1;
      let j = 0;
      let s = 0;
      for (const [k, job] of jobs) {
        if (job.status === "generating") {
          jobs.set(k, { ...job, status: "waiting" });
          j++;
        }
      }
      for (const [k, sec] of sections) {
        if (sec.status === "generating") {
          sections.set(k, { ...sec, status: "not_started" });
          s++;
        }
      }
      return { jobs: j, sections: s };
    },
  };
}

function tonePcm(ms = 600) {
  const n = Math.round((ms / 1000) * 24000);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(9000 * Math.sin(i / 5)), i * 2);
  return buf;
}

const SPEC = (voice, n = 2) => ({
  provider: "gemini",
  model: "gemini-3.8-flash-tts",
  voice,
  parts: Array.from({ length: n }, (_, i) => ({ text: `Line ${i} for ${voice}.`, style: "calm" })),
});

test("Test C: a failed character never touches successful reels; retry fixes only it", async () => {
  const store = makeStore();
  const failing = new Set(["Fenrir"]);
  let calls = 0;
  const fakeSynth = async (spec) => {
    calls++;
    if (failing.has(spec.voice)) throw new TtsError("Gemini API 503: unavailable", "server");
    return { pcm: tonePcm(), sampleRate: 24000, raw: wrapPcm(tonePcm()), model: spec.model };
  };
  const sleep = async () => {};

  const characters = ["Charon", "Fenrir", "Puck", "Kore", "Aoede"];
  const inputFor = (voice, i) => ({
    storyId: 1,
    jobKey: jobKeyFor(`${voice.toLowerCase()}_reel`, 0, 1),
    reelKey: `${voice.toLowerCase()}_reel`,
    sectionIndex: 0,
    spec: SPEC(voice),
    cacheKey: `hash-${voice}`,
    outputRelPath: `audio/sections/${voice.toLowerCase()}/s01.wav`,
    spokenChars: 50,
    maxAttempts: 2,
  });

  const results = [];
  for (let i = 0; i < characters.length; i++) {
    results.push(await generateSection(inputFor(characters[i], i), store, { synthesize: fakeSynth, sleep }));
  }

  // 4 succeeded, 1 failed — the failure is isolated.
  assert.equal(results.filter((r) => r.status === "completed").length, 4);
  const failed = results.find((r) => r.status === "failed");
  assert.equal(failed.errorCode, "server");
  assert.ok(store.files.size === 4, "successful audio is intact");
  assert.equal(store.sections.get("fenrir_reel#0").status, "failed");

  // Retry: only the failed character is re-requested (the UI loop calls
  // generate only for non-done sections; even if it called others they would
  // cache-hit with zero new requests).
  failing.clear();
  const callsBefore = calls;
  const retry = await generateSection(inputFor("Fenrir", 1), store, { synthesize: fakeSynth, sleep });
  assert.equal(retry.status, "completed");
  assert.equal(calls, callsBefore + 1, "exactly one new request");
  assert.equal(store.files.size, 5);

  // Re-running a completed section must NOT call the provider again.
  const again = await generateSection(inputFor("Puck", 2), store, { synthesize: fakeSynth, sleep });
  assert.equal(again.status, "completed");
  assert.equal(again.cacheHit, true);
  assert.equal(calls, callsBefore + 1, "no duplicate requests");
  assert.equal(store.usage.filter((u) => u.cacheHit).length, 1);
});

test("voice identity is pinned per request and never auto-replaced", async () => {
  const store = makeStore();
  const seen = [];
  const fakeSynth = async (spec) => {
    seen.push(spec.voice);
    return { pcm: tonePcm(), sampleRate: 24000, raw: wrapPcm(tonePcm()), model: spec.model };
  };
  await generateSection(
    {
      storyId: 1,
      jobKey: "k1",
      reelKey: "rahim_reel",
      sectionIndex: 0,
      spec: SPEC("Fenrir"),
      cacheKey: "h1",
      outputRelPath: "audio/x.wav",
      spokenChars: 10,
    },
    store,
    { synthesize: fakeSynth, sleep: async () => {} },
  );
  assert.deepEqual(seen, ["Fenrir"]);
});

test("Test D: segmentation runs purely from existing reel audio (zero TTS calls)", async () => {
  const store = makeStore();
  let calls = 0;
  const fakeSynth = async () => {
    calls++;
    // One reel with 3 turns separated by silence (like the real pipeline).
    const regions = [];
    let t = 0;
    for (let i = 0; i < 3; i++) {
      regions.push(tonePcm(700));
      regions.push(Buffer.alloc(24000 * 0.4 * 2)); // 400ms silence
      t += 1100;
    }
    const pcm = Buffer.concat(regions.slice(0, 5)); // speech,sil,speech,sil,speech
    return { pcm, sampleRate: 24000, raw: wrapPcm(pcm), model: "m" };
  };
  const gen = await generateSection(
    {
      storyId: 1,
      jobKey: "k1",
      reelKey: "rahim_reel",
      sectionIndex: 0,
      spec: SPEC("Fenrir"),
      cacheKey: "h1",
      outputRelPath: "audio/sections/rahim/s01.wav",
      spokenChars: 30,
    },
    store,
    { synthesize: fakeSynth, sleep: async () => {} },
  );
  assert.equal(gen.status, "completed");
  assert.equal(calls, 1);

  // "Interrupt then re-run segmentation": alignment only reads the stored wav.
  const stored = store.files.get(gen.file);
  const parsed = parseWav(stored);
  const turns = [{ dialogueId: "D002" }, { dialogueId: "D005" }, { dialogueId: "D008" }];
  const alignment = alignTurns(turns, parsed.pcm, { minGapMs: 250, safetyMarginMs: 50 });
  assert.equal(alignment.clips.length, 3);
  for (const clip of alignment.clips) {
    const pcm = extractClip(parsed.pcm, clip);
    assert.ok(pcm.length > 0);
    await store.saveFile(1, `audio/clips/rahim/${clip.dialogueId}.wav`, wrapPcm(pcm));
  }
  assert.equal(store.files.size, 4);
  assert.equal(calls, 1, "segmentation recovery must never re-call the TTS API");
});

test("Test F: interrupted jobs are recoverable; completed work is retained", async () => {
  const store = makeStore();
  const fakeSynth = async () => ({ pcm: tonePcm(), sampleRate: 24000, raw: wrapPcm(tonePcm()), model: "m" });
  await generateSection(
    {
      storyId: 1, jobKey: "done-job", reelKey: "r1", sectionIndex: 0,
      spec: SPEC("Kore"), cacheKey: "hd", outputRelPath: "audio/d.wav", spokenChars: 5,
    },
    store,
    { synthesize: fakeSynth, sleep: async () => {} },
  );
  // Simulate a crash mid-generation of a second section.
  store.jobs.set("stuck-job", { status: "generating" });
  store.sections.set("r2#0", { status: "generating" });

  const recovered = await recoverInterrupted(store);
  assert.deepEqual(recovered, { jobs: 1, sections: 1 });
  assert.equal(store.jobs.get("done-job").status, "completed", "completed work is retained");
  assert.equal(store.jobs.get("stuck-job").status, "waiting", "interrupted work becomes retryable");
  assert.equal(store.sections.get("r2#0").status, "not_started");
  assert.equal(store.files.size, 1);
});

test("QC-fatal output is never marked completed", async () => {
  const store = makeStore();
  const fakeSynth = async () => ({ pcm: Buffer.alloc(10), sampleRate: 24000, raw: Buffer.alloc(10), model: "m" });
  const res = await generateSection(
    {
      storyId: 1, jobKey: "bad", reelKey: "r9", sectionIndex: 0,
      spec: SPEC("Kore"), cacheKey: "hb", outputRelPath: "audio/b.wav", spokenChars: 5,
      maxAttempts: 1,
    },
    store,
    { synthesize: fakeSynth, sleep: async () => {} },
  );
  assert.equal(res.status, "failed");
  assert.equal(store.sections.get("r9#0").status, "failed");
  assert.equal(store.files.size, 0);
});

test("combined logical reel keeps sections in order (long-reel fallback)", async () => {
  const a = tonePcm(200);
  const b = tonePcm(300);
  const combined = combineSections([a, b], 0, 3);
  assert.equal(pcmDurationMs(combined), 500);
});

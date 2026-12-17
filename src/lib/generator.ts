/**
 * Generation orchestration for reel sections.
 *
 * Responsibilities (kept out of the HTTP layer so they are testable):
 *   - idempotency: identical work hits the audio cache and is never re-billed
 *   - job records with the full status vocabulary + attempt counts
 *   - error-aware retries (policy in src/lib/jobs.ts) around ONE request
 *   - output validation (QC) before a job is marked completed
 *   - usage accounting (incl. cache hits)
 *   - crash recovery: interrupted jobs are reset to a retryable state
 *
 * The provider is injectable. The production app always uses the real Gemini
 * client — the injectable seam exists so tests can exercise failure handling
 * without a live API key. No placeholder audio is ever produced in the app.
 */

import type { TtsRequestSpec, TtsAudioResult } from "./gemini.ts";
import { synthesize as geminiSynthesize } from "./gemini.ts";
import { classifyError, computeBackoff, requestHash, sha256, shouldRetry, TtsError } from "./jobs.ts";
import { checkAudio } from "./qc.ts";
import { wrapPcm, pcmDurationMs } from "./wav.ts";

export type CachedAudio = { file: string; storyId: number | null; durationMs: number | null; bytes: number };

export type GeneratorStore = {
  findCached(hash: string): Promise<CachedAudio | null>;
  storeCache(hash: string, rec: CachedAudio): Promise<void>;
  bumpCacheHit(hash: string): Promise<void>;
  saveFile(storyId: number, relPath: string, data: Buffer): Promise<{ file: string; hash: string; bytes: number }>;
  /** Create-or-update the job row keyed by jobKey. */
  upsertJob(jobKey: string, fields: Record<string, unknown>): Promise<void>;
  recordUsage(row: Record<string, unknown>): Promise<void>;
  /** Update the reel_sections row for (reelKey, sectionIndex). */
  setSectionState(reelKey: string, sectionIndex: number, fields: Record<string, unknown>): Promise<void>;
};

export type GenerateSectionInput = {
  storyId: number;
  jobKey: string;
  reelKey: string;
  sectionIndex: number;
  spec: TtsRequestSpec;
  cacheKey: string;
  /** Relative output path inside the project, e.g. audio/sections/rahim/x.wav */
  outputRelPath: string;
  spokenChars: number;
  maxAttempts?: number;
  timeoutMs?: number;
  cachePolicy?: "use" | "bypass";
};

export type GenerateSectionResult = {
  status: "completed" | "failed";
  cacheHit: boolean;
  file?: string;
  hash?: string;
  durationMs?: number;
  attempts: number;
  error?: string;
  errorCode?: string;
  usage?: Record<string, unknown>;
  qcWarnings?: string[];
};

export type SynthFn = (spec: TtsRequestSpec, opts?: Record<string, unknown>) => Promise<TtsAudioResult>;

const sleepDefault = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Generate one reel section. Never touches other sections' audio; on failure
 * the section is marked failed and existing assets stay intact.
 */
export async function generateSection(
  input: GenerateSectionInput,
  store: GeneratorStore,
  deps: { synthesize?: SynthFn; sleep?: (ms: number) => Promise<void>; maxAttempts?: number } = {},
): Promise<GenerateSectionResult> {
  const synth = deps.synthesize ?? (geminiSynthesize as unknown as SynthFn);
  const sleep = deps.sleep ?? sleepDefault;
  const maxAttempts = deps.maxAttempts ?? input.maxAttempts ?? 4;
  const baseJob = {
    storyId: input.storyId,
    type: "reel_section",
    provider: input.spec.provider,
    model: input.spec.model,
    voiceId: input.spec.voice,
    requestHash: input.cacheKey,
    maxAttempts,
    payload: { reelKey: input.reelKey, sectionIndex: input.sectionIndex, outputRelPath: input.outputRelPath },
  };

  await store.upsertJob(input.jobKey, { ...baseJob, status: "preparing" });

  // 1. Idempotency: identical completed work is reused from cache.
  if ((input.cachePolicy ?? "use") === "use") {
    const hit = await store.findCached(input.cacheKey);
    if (hit) {
      await store.bumpCacheHit(input.cacheKey);
      await store.setSectionState(input.reelKey, input.sectionIndex, {
        status: "completed",
        audioFile: hit.file,
        completedAt: new Date(),
        error: null,
        errorCode: null,
      });
      await store.upsertJob(input.jobKey, {
        ...baseJob,
        status: "completed",
        fileLocation: hit.file,
        completedAt: new Date(),
      });
      await store.recordUsage({
        storyId: input.storyId,
        requestHash: input.cacheKey,
        model: input.spec.model,
        status: "cache_hit",
        promptChars: input.spokenChars,
        outputMs: hit.durationMs ?? null,
        cacheHit: true,
      });
      return {
        status: "completed",
        cacheHit: true,
        file: hit.file,
        durationMs: hit.durationMs ?? undefined,
        attempts: 0,
      };
    }
  }

  // 2. Generate with error-aware retries around a single request.
  await store.setSectionState(input.reelKey, input.sectionIndex, {
    status: "generating",
    startedAt: new Date(),
    error: null,
    errorCode: null,
    attempts: 0,
  });

  let attempts = 0;
  let lastError: TtsError = new TtsError("Generation failed.", "unknown");
  while (attempts < maxAttempts) {
    attempts += 1;
    await store.setSectionState(input.reelKey, input.sectionIndex, { status: "generating", attempts });
    await store.upsertJob(input.jobKey, { ...baseJob, status: "generating", attemptCount: attempts, startedAt: new Date() });
    try {
      const result = await synth(input.spec, { maxAttempts: 1, timeoutMs: input.timeoutMs });
      // 3. Validate BEFORE declaring success.
      const wav = wrapPcm(result.pcm, result.sampleRate);
      const qc = checkAudio(wav);
      const fatal = qc.issues.find((i) => i.severity === "error" && (i.code === "empty_audio" || i.code === "missing_file" || i.code === "invalid_header"));
      if (fatal) {
        throw new TtsError(`Output validation failed: ${fatal.message}`, "invalid_audio");
      }
      const durationMs = pcmDurationMs(result.pcm, result.sampleRate);
      const saved = await store.saveFile(input.storyId, input.outputRelPath, wav);
      await store.storeCache(input.cacheKey, {
        file: saved.file,
        storyId: input.storyId,
        durationMs,
        bytes: saved.bytes,
      });
      await store.setSectionState(input.reelKey, input.sectionIndex, {
        status: "completed",
        audioFile: saved.file,
        audioHash: sha256(wav),
        completedAt: new Date(),
        error: null,
        errorCode: null,
        usage: result.usageMetadata ?? null,
      });
      await store.upsertJob(input.jobKey, {
        ...baseJob,
        status: "completed",
        attemptCount: attempts,
        fileLocation: saved.file,
        completedAt: new Date(),
        errorMessage: null,
        errorCode: null,
      });
      await store.recordUsage({
        storyId: input.storyId,
        requestHash: input.cacheKey,
        model: input.spec.model,
        status: "ok",
        promptChars: input.spokenChars,
        outputMs: durationMs,
        cacheHit: false,
        usageMetadata: result.usageMetadata ?? null,
      });
      return {
        status: "completed",
        cacheHit: false,
        file: saved.file,
        hash: saved.hash,
        durationMs,
        attempts,
        usage: result.usageMetadata,
        qcWarnings: qc.issues.filter((i) => i.severity === "warning").map((i) => i.message),
      };
    } catch (e) {
      lastError = e instanceof TtsError ? e : new TtsError(classifyError(e).message, classifyError(e).kind);
      const classified = classifyError(lastError);
      if (!shouldRetry(classified, attempts, maxAttempts)) break;
      await sleep(computeBackoff(attempts, lastError.retryAfterMs));
    }
  }

  // 4. Failure: mark only THIS section/job. Existing audio is never touched.
  await store.setSectionState(input.reelKey, input.sectionIndex, {
    status: "failed",
    error: lastError.message,
    errorCode: lastError.kind,
  });
  await store.upsertJob(input.jobKey, {
    ...baseJob,
    status: "failed",
    attemptCount: attempts,
    errorCode: lastError.kind,
    errorMessage: lastError.message,
    completedAt: new Date(),
  });
  await store.recordUsage({
    storyId: input.storyId,
    requestHash: input.cacheKey,
    model: input.spec.model,
    status: "failed",
    promptChars: input.spokenChars,
    cacheHit: false,
    error: lastError.message,
  });
  return { status: "failed", cacheHit: false, attempts, error: lastError.message, errorCode: lastError.kind };
}

/**
 * Crash recovery: jobs/sections interrupted mid-request ("generating") are
 * reset to a retryable state so a restart never loses completed work and never
 * silently duplicates in-flight requests (cache lookup happens before any
 * resubmission).
 */
export async function recoverInterrupted(
  store: GeneratorStore & {
    resetStaleGenerations(): Promise<{ jobs: number; sections: number }>;
  },
): Promise<{ jobs: number; sections: number }> {
  return store.resetStaleGenerations();
}

export function jobKeyFor(reelKey: string, sectionIndex: number, version: number): string {
  return `section:${reelKey}:${sectionIndex}:v${version}`;
}

export { requestHash };

/**
 * Generation job model: statuses, deterministic request identity (idempotency),
 * and error-aware retry policy.
 *
 * Retry policy (docs/REGENERATION_AND_RECOVERY.md):
 *   429              → retryable, honour Retry-After, capped exponential backoff + jitter
 *   500/502/503/504  → retryable, capped exponential backoff + jitter
 *   timeout/network  → retryable, but re-check the audio cache first (the prior
 *                      request may have completed after the client gave up)
 *   200 without audio→ retryable (incomplete generation), max 2 extra attempts
 *   400              → NOT retryable (invalid input/settings)
 *   401/403          → NOT retryable (auth/permission/quota — needs user action)
 *   404              → NOT retryable (bad model/endpoint)
 *   invalid audio    → retryable once (payload corruption), then fail
 */

import { createHash } from "node:crypto";

export const JOB_STATUSES = [
  "not_started",
  "waiting",
  "preparing",
  "generating",
  "receiving_audio",
  "validating",
  "aligning",
  "segmenting",
  "completed",
  "failed",
  "needs_review",
  "cancelled",
  "paused",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export type ErrorKind =
  | "rate_limit"
  | "server"
  | "timeout"
  | "network"
  | "bad_request"
  | "auth"
  | "not_found"
  | "empty_audio"
  | "invalid_audio"
  | "unknown";

export type ClassifiedError = {
  kind: ErrorKind;
  retryable: boolean;
  retryAfterMs?: number;
  message: string;
};

export class TtsError extends Error {
  kind: ErrorKind;
  statusCode?: number;
  retryAfterMs?: number;

  constructor(message: string, kind: ErrorKind, statusCode?: number, retryAfterMs?: number) {
    super(message);
    this.name = "TtsError";
    this.kind = kind;
    this.statusCode = statusCode;
    this.retryAfterMs = retryAfterMs;
  }
}

export function classifyHttpStatus(status: number, retryAfterHeader?: string | null): ClassifiedError {
  const retryAfterMs = parseRetryAfter(retryAfterHeader);
  if (status === 429) {
    return { kind: "rate_limit", retryable: true, retryAfterMs, message: `Rate limited (429).` };
  }
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return { kind: "server", retryable: true, message: `Provider server error (${status}).` };
  }
  if (status === 400) {
    return { kind: "bad_request", retryable: false, message: `Invalid request (400) — check input and settings.` };
  }
  if (status === 401 || status === 403) {
    return {
      kind: "auth",
      retryable: false,
      message: `Authentication/permission problem (${status}) — check the API key, project access and quota.`,
    };
  }
  if (status === 404) {
    return { kind: "not_found", retryable: false, message: `Endpoint or model not found (404) — check the model ID.` };
  }
  return {
    kind: "unknown",
    retryable: status >= 500,
    message: `Unexpected provider status ${status}.`,
  };
}

export function parseRetryAfter(header?: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(60_000, seconds * 1000);
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.min(60_000, Math.max(0, date - Date.now()));
  return undefined;
}

export function classifyError(e: unknown): ClassifiedError {
  if (e instanceof TtsError) {
    return {
      kind: e.kind,
      retryable: e.kind === "rate_limit" || e.kind === "server" || e.kind === "timeout" ||
        e.kind === "network" || e.kind === "empty_audio" || e.kind === "invalid_audio",
      retryAfterMs: e.retryAfterMs,
      message: e.message,
    };
  }
  if (e instanceof Error) {
    if (e.name === "AbortError" || e.name === "TimeoutError" || /timeout|timed out/i.test(e.message)) {
      return { kind: "timeout", retryable: true, message: "Request timed out." };
    }
    if (/fetch failed|network|ECONNREFUSED|ECONNRESET|ENOTFOUND|socket/i.test(e.message)) {
      return { kind: "network", retryable: true, message: `Network error: ${e.message}` };
    }
    return { kind: "unknown", retryable: false, message: e.message };
  }
  return { kind: "unknown", retryable: false, message: String(e) };
}

/**
 * Capped exponential backoff with jitter. `retryAfterMs` from the provider
 * always wins (but is itself capped).
 */
export function computeBackoff(attempt: number, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined) return Math.min(60_000, retryAfterMs);
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
  const jitter = Math.round(Math.random() * base * 0.25);
  return base + jitter;
}

export function shouldRetry(classified: ClassifiedError, attempt: number, maxAttempts: number): boolean {
  if (!classified.retryable) return false;
  if (classified.kind === "empty_audio" || classified.kind === "invalid_audio") return attempt < 2;
  return attempt < maxAttempts;
}

// ---------------------------------------------------------------------------
// Idempotency
// ---------------------------------------------------------------------------

/**
 * Deterministic request identity derived from the NORMALISED request content:
 * text, dialogue IDs, character, voice config, model, provider, performance
 * metadata, and output settings. Identical work always hashes identically, so
 * successful outputs are reused from cache instead of re-billed.
 */
export function requestHash(input: unknown): string {
  return createHash("sha256").update(canonicalJson(input)).digest("hex");
}

export function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/** JSON with recursively sorted object keys (stable across runs). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

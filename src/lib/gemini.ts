import { db } from "@/db";
import { settings } from "@/db/schema";
import { eq } from "drizzle-orm";
import { readPcm } from "./wav";
import {
  DEFAULT_MODEL,
  GeminiError,
  buildLegacyBody,
  buildPrompt,
  buildStructuredBody,
  buildTurns,
  describeHttpError,
  extractPcm,
  fallbackChain,
  resolveVoices,
  usesStructuredTurns,
  type CharacterLike,
} from "./tts-request";
import type { ScriptLine } from "./parser";

const API_ROOT = "https://generativelanguage.googleapis.com/v1beta/models";

export type AppSettings = {
  model: string;
  gapSeconds: number;
  normalize: boolean;
  delaySeconds: number;
};

export async function getSetting(key: string): Promise<string | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
}

export async function deleteSetting(key: string): Promise<void> {
  await db.delete(settings).where(eq(settings.key, key));
}

const num = (v: string | null, fallback: number, min: number, max: number) => {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export async function loadSettings(): Promise<AppSettings> {
  const rows = await db.select().from(settings);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    model: map.get("model") || process.env.GEMINI_TTS_MODEL || DEFAULT_MODEL,
    gapSeconds: num(map.get("gapSeconds") ?? null, 0.6, 0, 5),
    normalize: map.get("normalize") !== "0",
    delaySeconds: num(map.get("delaySeconds") ?? null, 1, 0, 60),
  };
}

/** The API key from the environment, or the one saved in Settings. Never sent to the browser. */
export async function getApiKey(): Promise<string | null> {
  return process.env.GEMINI_API_KEY?.trim() || (await getSetting("apiKey"))?.trim() || null;
}

export async function geminiConfigured(): Promise<boolean> {
  return Boolean(await getApiKey());
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sendToModel(model: string, body: unknown, apiKey: string): Promise<Buffer> {
  const json = JSON.stringify(body);
  const maxAttempts = 5;
  let last: GeminiError | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await fetch(`${API_ROOT}/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: json,
        signal: AbortSignal.timeout(240_000),
      });
      const text = await res.text();
      if (res.ok) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new GeminiError("Gemini returned an unreadable response.", { retryable: true });
        }
        return extractPcm(parsed, (b64) => Buffer.from(b64, "base64"), readPcm);
      }
      const ra = Number(res.headers.get("retry-after"));
      last = describeHttpError(res.status, text, Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined);
    } catch (e) {
      if (e instanceof GeminiError) last = e;
      else last = new GeminiError(`Network problem: ${e instanceof Error ? e.message : String(e)}. Check your internet connection.`, { retryable: true });
    }
    if (!last.retryable || attempt >= maxAttempts - 1) break;
    const backoff = 2000 * 2 ** attempt;
    await sleep(Math.min(90_000, Math.max(backoff, last.retryAfterMs ?? 0)));
  }
  throw last ?? new GeminiError("Unknown Gemini error.");
}

async function sendWithFallback(preferred: string, build: (model: string) => unknown): Promise<Buffer> {
  const apiKey = await getApiKey();
  if (!apiKey) throw new GeminiError("No Gemini API key is configured. Add one in Settings.", { fatal: true });
  const chain = fallbackChain(preferred);
  let last: GeminiError | null = null;
  for (let i = 0; i < chain.length; i++) {
    try {
      return await sendToModel(chain[i], build(chain[i]), apiKey);
    } catch (e) {
      if (e instanceof GeminiError && e.status === 404 && i < chain.length - 1) {
        last = e;
        continue;
      }
      throw e;
    }
  }
  throw last ?? new GeminiError("Unknown Gemini error.");
}

/** Returns raw 16-bit mono 24 kHz PCM for one request group. */
export async function synthesizeGroup(
  model: string,
  group: { speakers: string[]; text: string; lines?: ScriptLine[] | null },
  library: CharacterLike[],
): Promise<Buffer> {
  const voices = resolveVoices(group.speakers, library);
  const turns = buildTurns(group.speakers, group.text, group.lines, library);
  const prompt = buildPrompt(group.speakers, group.text, library);
  return sendWithFallback(model, (m) =>
    usesStructuredTurns(m) ? buildStructuredBody(turns, voices) : buildLegacyBody(prompt, voices),
  );
}

/** Short single-voice synthesis for voice previews and the connection test. */
export async function synthesizeText(model: string, text: string, voice: string, style?: string | null): Promise<Buffer> {
  const voices = [{ speaker: "Speaker", voice }];
  const st = style?.trim() || null;
  return sendWithFallback(model, (m) =>
    usesStructuredTurns(m)
      ? buildStructuredBody([{ speaker: "Speaker", text, style: st }], voices)
      : buildLegacyBody(st ? `Say ${st}:\n\n${text}` : text, voices),
  );
}

export { GeminiError };

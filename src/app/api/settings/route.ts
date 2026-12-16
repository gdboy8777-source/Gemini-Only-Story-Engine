import { getSettings, saveSettings } from "@/lib/story-service";
import { MODEL_REGISTRY, DEFAULT_SETTINGS } from "@/lib/settings";
import { geminiConfigured } from "@/lib/gemini";

export const dynamic = "force-dynamic";

/** Global studio settings + model registry. API keys are NEVER included. */
export async function GET() {
  const settings = await getSettings();
  return Response.json({
    settings,
    modelRegistry: MODEL_REGISTRY,
    defaults: DEFAULT_SETTINGS,
    api: {
      keyConfigured: geminiConfigured(),
      // Never expose the key itself — only whether one is configured.
      keySource: process.env.GEMINI_API_KEY ? "environment (GEMINI_API_KEY)" : "not configured",
    },
  });
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => ({}));
  const allowed: Record<string, "string" | "number" | "enum"> = {
    ttsModel: "string",
    requestTimeoutMs: "number",
    maxAttempts: "number",
    maxConcurrency: "number",
    maxCharsPerSection: "number",
    maxTurnsPerSection: "number",
    audioFormat: "enum",
    sampleRate: "number",
    vadThresholdDb: "number",
    minGapMs: "number",
    safetyMarginMs: "number",
    defaultGapMs: "number",
    legacyStyleMode: "enum",
    cachePolicy: "enum",
  };
  const patch: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(allowed)) {
    if (body?.[key] === undefined) continue;
    const v = body[key];
    if (kind === "number") {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) return Response.json({ error: `Invalid ${key}.` }, { status: 400 });
      patch[key] = n;
    } else {
      patch[key] = String(v);
    }
  }
  if (patch.audioFormat && !["AUDIO_WAV", "AUDIO_L16"].includes(patch.audioFormat as string)) {
    return Response.json({ error: "audioFormat must be AUDIO_WAV or AUDIO_L16." }, { status: 400 });
  }
  if (patch.legacyStyleMode && !["inline_hints", "ignore"].includes(patch.legacyStyleMode as string)) {
    return Response.json({ error: "legacyStyleMode must be inline_hints or ignore." }, { status: 400 });
  }
  if (patch.cachePolicy && !["use", "bypass"].includes(patch.cachePolicy as string)) {
    return Response.json({ error: "cachePolicy must be use or bypass." }, { status: 400 });
  }
  const next = await saveSettings(patch as Parameters<typeof saveSettings>[0]);
  return Response.json(next);
}

import { MODELS } from "@/lib/tts-request";
import { deleteSetting, getSetting, loadSettings, setSetting } from "@/lib/gemini";

export const dynamic = "force-dynamic";

async function snapshot() {
  const s = await loadSettings();
  const saved = await getSetting("apiKey");
  const env = Boolean(process.env.GEMINI_API_KEY?.trim());
  return {
    ...s,
    models: MODELS,
    keySource: env ? "environment" : saved ? "saved" : null,
    keyHint: !env && saved ? `…${saved.slice(-4)}` : null,
  };
}

export async function GET() {
  return Response.json(await snapshot());
}

export async function PUT(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: "Invalid request." }, { status: 400 });
  if (typeof body.model === "string" && MODELS.some((m) => m.id === body.model)) await setSetting("model", body.model);
  if (body.gapSeconds !== undefined) await setSetting("gapSeconds", String(Math.min(5, Math.max(0, Number(body.gapSeconds) || 0))));
  if (body.delaySeconds !== undefined) await setSetting("delaySeconds", String(Math.min(60, Math.max(0, Number(body.delaySeconds) || 0))));
  if (body.normalize !== undefined) await setSetting("normalize", body.normalize ? "1" : "0");
  if (typeof body.apiKey === "string") {
    const key = body.apiKey.trim();
    if (key) await setSetting("apiKey", key);
    else await deleteSetting("apiKey");
  }
  return Response.json(await snapshot());
}

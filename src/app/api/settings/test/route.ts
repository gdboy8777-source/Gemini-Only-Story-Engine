import { GeminiError, loadSettings, synthesizeText } from "@/lib/gemini";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST() {
  try {
    const { model } = await loadSettings();
    const pcm = await synthesizeText(model, "Hello!", "Kore");
    return Response.json({ ok: true, message: `The key works (${Math.round(pcm.length / 1024)} KB of audio received).` });
  } catch (e) {
    return Response.json({ ok: false, message: e instanceof Error ? e.message : "Test failed", fatal: e instanceof GeminiError && e.fatal });
  }
}

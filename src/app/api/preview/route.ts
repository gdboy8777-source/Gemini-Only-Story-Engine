import { GEMINI_VOICES } from "@/lib/voices";
import { GeminiError, loadSettings, synthesizeText } from "@/lib/gemini";
import { wrapPcm } from "@/lib/wav";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const voice = String(body?.voice ?? "");
  const text = String(body?.text ?? "").trim().slice(0, 300) || "Hello! This is how I sound in your story.";
  const style = body?.style ? String(body.style).slice(0, 200) : null;
  if (!GEMINI_VOICES.includes(voice)) return Response.json({ error: "Unknown voice." }, { status: 400 });
  try {
    const { model } = await loadSettings();
    const pcm = await synthesizeText(model, text, voice, style);
    return new Response(new Uint8Array(wrapPcm(pcm)), { headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" } });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Preview failed";
    return Response.json({ error: message }, { status: e instanceof GeminiError && e.fatal ? 401 : 502 });
  }
}

import { generateVoicePreview } from "@/lib/story-service";
import { geminiConfigured } from "@/lib/gemini";
import { COMPARE_TEXT, PREVIEW_LINES, GEMINI_VOICES } from "@/lib/voices";
import { readProjectFile } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Voice preview samples (cached). All compared candidates speak the SAME fixed
 * text (COMPARE_TEXT) so comparisons are fair. Previews are illustrative —
 * they are not a guarantee of identical performance inside a full story.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const voiceId = String(body?.voiceId ?? "").trim();
  const modelId = String(body?.modelId ?? "gemini-3.8-flash-tts").trim();
  const previewKey = String(body?.previewKey ?? "compare").trim();
  const language = body?.language ? String(body.language) : null;

  if (!voiceId) return Response.json({ error: "voiceId is required." }, { status: 400 });
  if (!geminiConfigured()) {
    return Response.json(
      { error: "GEMINI_API_KEY is not configured on the server — voice previews need the API." },
      { status: 503 },
    );
  }
  try {
    const result = await generateVoicePreview({
      voiceId,
      modelId,
      previewKey: body?.text ? "custom" : previewKey,
      language,
      text: body?.text ? String(body.text).slice(0, 500) : undefined,
      style: body?.style ? String(body.style).slice(0, 200) : undefined,
    });
    return Response.json({ ...result, url: `/api/voices/preview/audio?file=${encodeURIComponent(result.file)}` });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Preview failed." }, { status: 502 });
  }
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const file = url.searchParams.get("file");
  if (!file || file.includes("..")) return Response.json({ error: "Bad file." }, { status: 400 });
  try {
    const buf = await readProjectFile(0, file);
    return new Response(new Uint8Array(buf), {
      headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Not found." }, { status: 404 });
  }
}

export async function PUT() {
  // Catalog metadata for the voice studio UI (no API call needed).
  return Response.json({ voices: GEMINI_VOICES, previewLines: PREVIEW_LINES, compareText: COMPARE_TEXT });
}

import { db } from "@/db";
import { characters, segments } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { buildPrompt, geminiConfigured, resolveVoices, synthesizeLegacy } from "@/lib/gemini";
import { saveAudio } from "@/lib/storage";
import { wrapPcm } from "@/lib/wav";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const [seg] = await db.select().from(segments).where(eq(segments.id, id));
  if (!seg) return Response.json({ error: "Not found" }, { status: 404 });

  if (!geminiConfigured()) {
    const message = "GEMINI_API_KEY is not configured on the server.";
    await db.update(segments).set({ status: "failed", error: message }).where(eq(segments.id, id));
    return Response.json({ status: "failed", error: message }, { status: 503 });
  }

  await db
    .update(segments)
    .set({ status: "generating", error: null, attempts: sql`${segments.attempts} + 1` })
    .where(eq(segments.id, id));

  try {
    const library = await db.select().from(characters);
    const voices = resolveVoices(seg.speakers, library);
    const prompt = buildPrompt(seg.speakers, seg.text, library);
    const pcm = await synthesizeLegacy(prompt, voices);
    const file = await saveAudio(`segment-${id}.wav`, wrapPcm(pcm));
    await db
      .update(segments)
      .set({ status: "done", audioFile: file, error: null })
      .where(eq(segments.id, id));
    return Response.json({ status: "done" });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Generation failed";
    await db.update(segments).set({ status: "failed", error: message }).where(eq(segments.id, id));
    return Response.json({ status: "failed", error: message }, { status: 502 });
  }
}

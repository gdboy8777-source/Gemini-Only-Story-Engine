import { db } from "@/db";
import { characters, segments } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { GeminiError, geminiConfigured, loadSettings, synthesizeGroup } from "@/lib/gemini";
import { deleteAudio, saveAudio } from "@/lib/storage";
import { voiceSignature } from "@/lib/tts-request";
import { wrapPcm } from "@/lib/wav";
import { randomUUID } from "node:crypto";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const [seg] = await db.select().from(segments).where(eq(segments.id, id));
  if (!seg) return Response.json({ error: "Not found" }, { status: 404 });

  if (!(await geminiConfigured())) {
    const message = "No Gemini API key is configured. Open Settings and paste your key.";
    await db.update(segments).set({ status: "failed", error: message }).where(eq(segments.id, id));
    return Response.json({ status: "failed", error: message, fatal: true }, { status: 503 });
  }

  await db
    .update(segments)
    .set({ status: "generating", error: null, attempts: sql`${segments.attempts} + 1` })
    .where(eq(segments.id, id));

  try {
    const library = await db.select().from(characters);
    const { model } = await loadSettings();
    const pcm = await synthesizeGroup(model, { speakers: seg.speakers, text: seg.text, lines: seg.lines }, library);
    const file = await saveAudio(`segment-${id}-${randomUUID().slice(0, 8)}.wav`, wrapPcm(pcm));
    if (seg.audioFile && seg.audioFile !== file) await deleteAudio(seg.audioFile);
    await db
      .update(segments)
      .set({ status: "done", audioFile: file, error: null, voiceSig: voiceSignature(seg.speakers, library) })
      .where(eq(segments.id, id));
    return Response.json({ status: "done", audio: file });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Generation failed";
    const fatal = e instanceof GeminiError && e.fatal;
    await db
      .update(segments)
      .set({ status: seg.audioFile ? "done" : "failed", error: message })
      .where(eq(segments.id, id));
    return Response.json({ status: "failed", error: message, fatal }, { status: 502 });
  }
}

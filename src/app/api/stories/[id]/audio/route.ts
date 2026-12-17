import { db } from "@/db";
import { characters, segments, stories } from "@/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { readAudio } from "@/lib/storage";
import { mergePcm, normalizePeak, readPcm, wrapPcm } from "@/lib/wav";
import { loadSettings } from "@/lib/gemini";
import { voiceSignature } from "@/lib/tts-request";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const [story] = await db.select().from(stories).where(eq(stories.id, id));
  if (!story) return Response.json({ error: "Not found" }, { status: 404 });
  const library = await db.select().from(characters);
  const done = (
    await db.select().from(segments).where(and(eq(segments.storyId, id), eq(segments.status, "done"))).orderBy(asc(segments.position))
  ).filter((s) => s.audioFile && s.voiceSig === voiceSignature(s.speakers, library));
  if (done.length === 0) return Response.json({ error: "No generated audio yet." }, { status: 404 });

  const { gapSeconds, normalize } = await loadSettings();
  const parts: Buffer[] = [];
  for (const s of done) {
    try {
      parts.push(readPcm(await readAudio(s.audioFile!)));
    } catch {
      /* skip missing files */
    }
  }
  if (parts.length === 0) return Response.json({ error: "Audio files are missing." }, { status: 404 });
  let pcm = mergePcm(parts, gapSeconds);
  if (normalize) pcm = normalizePeak(pcm);
  const inline = new URL(req.url).searchParams.get("inline") === "1";
  const filename = story.title.replace(/[^\p{L}\p{N}.-]+/gu, "_") || "story";
  return new Response(new Uint8Array(wrapPcm(pcm)), {
    headers: {
      "Content-Type": "audio/wav",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(filename)}.wav`,
      "Cache-Control": "no-store",
    },
  });
}

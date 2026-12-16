import { db } from "@/db";
import { segments, stories } from "@/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { readAudio, readProjectFile } from "@/lib/storage";
import { mergeWavs } from "@/lib/wav";
import { latestFinalFile } from "@/lib/story-service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Final story audio. Prefers the studio timeline export; falls back to the
 * legacy v0.1 chronological segment merge for old projects.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const [story] = await db.select().from(stories).where(eq(stories.id, id));
  if (!story) return Response.json({ error: "Not found" }, { status: 404 });
  const filename = story.title.replace(/[^\w.-]+/g, "_") || "story";

  const final = await latestFinalFile(id);
  if (final) {
    try {
      const data = await readProjectFile(id, final.file);
      return new Response(new Uint8Array(data), {
        headers: {
          "Content-Type": "audio/wav",
          "Content-Disposition": `attachment; filename="${filename}.wav"`,
        },
      });
    } catch {
      /* fall back */
    }
  }

  // Legacy path (v0.1 stories).
  const done = await db
    .select()
    .from(segments)
    .where(and(eq(segments.storyId, id), eq(segments.status, "done")))
    .orderBy(asc(segments.position));
  if (done.length === 0) {
    return Response.json({ error: "No generated audio yet." }, { status: 404 });
  }
  const wavs = await Promise.all(done.map((s) => readAudio(s.audioFile!)));
  const merged = mergeWavs(wavs);
  return new Response(new Uint8Array(merged), {
    headers: {
      "Content-Type": "audio/wav",
      "Content-Disposition": `attachment; filename="${filename}.wav"`,
    },
  });
}

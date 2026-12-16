import { db } from "@/db";
import { reels } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { readProjectFile } from "@/lib/storage";
import { combineSections } from "@/lib/timeline";
import { parseWav, wrapPcm, SAMPLE_RATE } from "@/lib/wav";
import { reelSections } from "@/db/schema";
import { asc } from "drizzle-orm";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; reelKey: string }> };

/**
 * Combined logical master reel for one character. Sections are concatenated
 * in order; the per-section source files remain untouched.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const p = await params;
  const storyId = Number(p.id);
  const [reelRow] = await db
    .select()
    .from(reels)
    .where(and(eq(reels.storyId, storyId), eq(reels.reelKey, p.reelKey)))
    .limit(1);
  if (!reelRow) return Response.json({ error: "Reel not found." }, { status: 404 });

  if (reelRow.combinedFile) {
    try {
      const buf = await readProjectFile(storyId, reelRow.combinedFile);
      return new Response(new Uint8Array(buf), {
        headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
      });
    } catch {
      /* fall through to on-the-fly combination */
    }
  }

  const sections = await db
    .select()
    .from(reelSections)
    .where(eq(reelSections.reelId, reelRow.id))
    .orderBy(asc(reelSections.sectionIndex));
  const ready = sections.filter((s) => s.status === "completed" && s.audioFile);
  if (ready.length === 0) return Response.json({ error: "No generated audio yet." }, { status: 404 });

  const pcms: Buffer[] = [];
  for (const s of ready) {
    const buf = await readProjectFile(storyId, s.audioFile!);
    const parsed = parseWav(buf);
    pcms.push(parsed ? parsed.pcm : buf);
  }
  const combined = wrapPcm(combineSections(pcms, 0, 3, SAMPLE_RATE), SAMPLE_RATE);
  return new Response(new Uint8Array(combined), {
    headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
  });
}

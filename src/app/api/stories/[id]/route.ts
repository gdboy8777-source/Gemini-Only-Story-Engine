import { db } from "@/db";
import { segments, stories } from "@/db/schema";
import { eq } from "drizzle-orm";
import { deleteAudio } from "@/lib/storage";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const segs = await db.select().from(segments).where(eq(segments.storyId, id));
  await Promise.all(segs.filter((s) => s.audioFile).map((s) => deleteAudio(s.audioFile!)));
  await db.delete(stories).where(eq(stories.id, id));
  return Response.json({ ok: true });
}

import { db } from "@/db";
import { segments, stories } from "@/db/schema";
import { eq } from "drizzle-orm";
import { deleteAudio } from "@/lib/storage";
import { clampMaxChars, updateStory } from "@/lib/story-service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const [story] = await db.select().from(stories).where(eq(stories.id, id));
  if (!story) return Response.json({ error: "Not found" }, { status: 404 });
  const body = await req.json().catch(() => null);
  const title = String(body?.title ?? story.title).trim() || "Untitled story";
  const script = String(body?.script ?? story.script);
  try {
    return Response.json(await updateStory(id, title, script, clampMaxChars(body?.maxChars ?? story.maxChars)));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Failed to save" }, { status: 400 });
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const segs = await db.select().from(segments).where(eq(segments.storyId, id));
  await Promise.all(segs.filter((s) => s.audioFile).map((s) => deleteAudio(s.audioFile!)));
  await db.delete(stories).where(eq(stories.id, id));
  return Response.json({ ok: true });
}

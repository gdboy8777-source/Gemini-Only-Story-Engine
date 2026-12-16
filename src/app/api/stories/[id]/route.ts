import { db } from "@/db";
import { clips, stories, audioVersions } from "@/db/schema";
import { eq } from "drizzle-orm";
import { deleteProjectFile, projectDir } from "@/lib/storage";
import { getStoryState } from "@/lib/story-service";
import { rm } from "node:fs/promises";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const state = await getStoryState(id);
  if (!state) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(state);
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  // Remove audio assets first, then rows (cascade cleans children).
  const clipRows = await db.select().from(clips).where(eq(clips.storyId, id));
  for (const c of clipRows) {
    if (c.audioFile) await deleteProjectFile(id, c.audioFile).catch(() => undefined);
  }
  const versions = await db.select().from(audioVersions).where(eq(audioVersions.storyId, id));
  for (const v of versions) {
    await deleteProjectFile(id, v.file).catch(() => undefined);
  }
  await db.delete(stories).where(eq(stories.id, id));
  // Legacy segment audio (v0.1 flat storage) is cleaned by cascade + old path.
  await rm(projectDir(id), { recursive: true, force: true }).catch(() => undefined);
  return Response.json({ ok: true });
}

export async function PATCH(req: Request, { params }: Ctx) {
  // Rename story / update script text without re-parsing.
  const id = Number((await params).id);
  const body = await req.json().catch(() => null);
  const patch: { title?: string; script?: string } = {};
  if (body?.title !== undefined) patch.title = String(body.title).slice(0, 200);
  if (body?.script !== undefined) patch.script = String(body.script);
  const [row] = await db.update(stories).set(patch).where(eq(stories.id, id)).returning();
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(row);
}

import { db } from "@/db";
import { pronunciations } from "@/db/schema";
import { and, eq, isNull, or } from "drizzle-orm";
import { validateEntry } from "@/lib/pronunciation";

export const dynamic = "force-dynamic";

/** Global (storyId null) + project-scoped pronunciation entries. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const storyId = url.searchParams.get("storyId");
  const rows = await db
    .select()
    .from(pronunciations)
    .where(storyId ? or(isNull(pronunciations.storyId), eq(pronunciations.storyId, Number(storyId))) : isNull(pronunciations.storyId));
  return Response.json(rows);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const entry = {
    pattern: String(body?.pattern ?? ""),
    replacement: String(body?.replacement ?? ""),
    isRegex: Boolean(body?.isRegex),
    caseSensitive: Boolean(body?.caseSensitive),
    note: body?.note ? String(body.note).slice(0, 500) : null,
    storyId: body?.storyId ? Number(body.storyId) : null,
  };
  const problem = validateEntry(entry);
  if (problem) return Response.json({ error: problem }, { status: 400 });
  const [row] = await db.insert(pronunciations).values(entry).returning();
  return Response.json(row, { status: 201 });
}

export async function DELETE(req: Request) {
  const body = await req.json().catch(() => ({}));
  const id = Number(body?.id ?? 0);
  const deleted = await db.delete(pronunciations).where(eq(pronunciations.id, id)).returning();
  if (deleted.length === 0) return Response.json({ error: "Not found." }, { status: 404 });
  return Response.json({ ok: true });
}

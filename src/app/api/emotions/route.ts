import { db } from "@/db";
import { emotions } from "@/db/schema";
import { asc, eq } from "drizzle-orm";
import { EMOTION_LIBRARY } from "@/lib/emotions";

export const dynamic = "force-dynamic";

/**
 * Editable emotion & performance library. Seeded from the built-in defaults on
 * first access; users can edit each emotion's provider style instruction.
 */
async function ensureSeeded() {
  const rows = await db.select().from(emotions).limit(1);
  if (rows.length > 0) return;
  await db.insert(emotions).values(
    EMOTION_LIBRARY.map((e) => ({
      key: e.key,
      label: e.label,
      style: e.style,
      aliases: e.aliases,
      isBuiltin: true,
      sortOrder: e.sortOrder,
    })),
  ).onConflictDoNothing();
}

export async function GET() {
  await ensureSeeded();
  const rows = await db.select().from(emotions).orderBy(asc(emotions.sortOrder));
  return Response.json(rows);
}

export async function PUT(req: Request) {
  await ensureSeeded();
  const body = await req.json().catch(() => ({}));
  const key = String(body?.key ?? "");
  const [row] = await db.select().from(emotions).where(eq(emotions.key, key)).limit(1);
  if (!row) return Response.json({ error: "Unknown emotion key." }, { status: 404 });
  const patch: Record<string, unknown> = {};
  if (body?.style !== undefined) patch.style = String(body.style).slice(0, 200);
  if (body?.label !== undefined) patch.label = String(body.label).slice(0, 80);
  const [updated] = await db.update(emotions).set(patch).where(eq(emotions.key, key)).returning();
  return Response.json(updated);
}

import { db } from "@/db";
import { characters } from "@/db/schema";
import { eq } from "drizzle-orm";
import { GEMINI_VOICES } from "@/lib/voices";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const voice = String(body?.voice ?? "");
  const style = body?.style ? String(body.style).trim() : null;
  if (!(GEMINI_VOICES as readonly string[]).includes(voice)) {
    return Response.json({ error: "Unknown voice." }, { status: 400 });
  }
  const [row] = await db
    .update(characters)
    .set({ voice, style })
    .where(eq(characters.id, Number(id)))
    .returning();
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(row);
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { id } = await params;
  await db.delete(characters).where(eq(characters.id, Number(id)));
  return Response.json({ ok: true });
}

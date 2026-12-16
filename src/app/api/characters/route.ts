import { db } from "@/db";
import { characters } from "@/db/schema";
import { asc } from "drizzle-orm";
import { GEMINI_VOICES } from "@/lib/voices";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db.select().from(characters).orderBy(asc(characters.name));
  return Response.json(rows);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const name = String(body?.name ?? "").trim();
  const voice = String(body?.voice ?? "Kore");
  const style = body?.style ? String(body.style).trim() : null;
  if (!name || name.length > 80) {
    return Response.json({ error: "Name is required (max 80 chars)." }, { status: 400 });
  }
  if (!(GEMINI_VOICES as readonly string[]).includes(voice)) {
    return Response.json({ error: "Unknown voice." }, { status: 400 });
  }
  try {
    const [row] = await db.insert(characters).values({ name, voice, style }).returning();
    return Response.json(row, { status: 201 });
  } catch {
    return Response.json({ error: "A character with that name already exists." }, { status: 409 });
  }
}

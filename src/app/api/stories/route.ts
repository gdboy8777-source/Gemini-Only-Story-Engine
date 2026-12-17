import { db } from "@/db";
import { stories } from "@/db/schema";
import { desc } from "drizzle-orm";
import { clampMaxChars, createStory } from "@/lib/story-service";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db.select().from(stories).orderBy(desc(stories.updatedAt));
  return Response.json(rows);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const title = String(body?.title ?? "").trim() || "Untitled story";
  const script = String(body?.script ?? "");
  try {
    const result = await createStory(title, script, clampMaxChars(body?.maxChars));
    return Response.json(result, { status: 201 });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Failed to create story" }, { status: 400 });
  }
}

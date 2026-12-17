import { db } from "@/db";
import { segments } from "@/db/schema";
import { eq } from "drizzle-orm";
import { readAudio } from "@/lib/storage";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const [seg] = await db.select().from(segments).where(eq(segments.id, id));
  if (!seg?.audioFile) return Response.json({ error: "No audio" }, { status: 404 });
  try {
    const data = await readAudio(seg.audioFile);
    return new Response(new Uint8Array(data), { headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Audio file missing" }, { status: 404 });
  }
}

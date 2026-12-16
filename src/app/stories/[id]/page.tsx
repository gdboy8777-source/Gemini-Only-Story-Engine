import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { segments, stories } from "@/db/schema";
import StoryRunner from "./story-runner";

export const dynamic = "force-dynamic";

export default async function StoryPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [story] = await db.select().from(stories).where(eq(stories.id, id));
  if (!story) notFound();
  const rows = await db
    .select({
      id: segments.id,
      position: segments.position,
      speakers: segments.speakers,
      text: segments.text,
      charCount: segments.charCount,
      status: segments.status,
      error: segments.error,
    })
    .from(segments)
    .where(eq(segments.storyId, id))
    .orderBy(asc(segments.position));

  // A segment left "generating" by an interrupted run is treated as pending.
  const initial = rows.map((r) => (r.status === "generating" ? { ...r, status: "pending" } : r));

  return <StoryRunner storyId={story.id} title={story.title} initial={initial} />;
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { characters, segments, stories } from "@/db/schema";
import { loadSettings } from "@/lib/gemini";
import { voiceSignature } from "@/lib/tts-request";
import StoryRunner from "./story-runner";

export const dynamic = "force-dynamic";

export default async function StoryPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [story] = await db.select().from(stories).where(eq(stories.id, id));
  if (!story) notFound();
  const library = await db.select().from(characters);
  const rows = await db.select().from(segments).where(eq(segments.storyId, id)).orderBy(asc(segments.position));
  const settings = await loadSettings();

  const initial = rows.map((r) => {
    // A part left "generating" by an interrupted run, or generated with a voice that has changed since, needs generating again.
    const stale = r.status === "done" && r.voiceSig !== voiceSignature(r.speakers, library);
    const status = r.status === "generating" ? "pending" : stale ? "pending" : r.status;
    return { id: r.id, position: r.position, speakers: r.speakers, text: r.text, charCount: r.charCount, status, error: r.error, hasAudio: Boolean(r.audioFile), stale };
  });
  const cast = [...new Set(rows.flatMap((r) => r.speakers))].map((name) => {
    const c = library.find((x) => x.name.toLowerCase() === name.toLowerCase());
    return { name, voice: c?.voice ?? "Kore" };
  });

  return (
    <div>
      <Link href="/" className="text-sm text-slate-400 hover:text-white">← All stories</Link>
      <StoryRunner
        key={story.updatedAt.getTime()}
        storyId={story.id}
        title={story.title}
        script={story.script}
        maxChars={story.maxChars}
        initial={initial}
        cast={cast}
        delaySeconds={settings.delaySeconds}
      />
    </div>
  );
}

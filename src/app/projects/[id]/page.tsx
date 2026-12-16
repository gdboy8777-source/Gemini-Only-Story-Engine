import { notFound } from "next/navigation";
import { getStoryState } from "@/lib/story-service";
import Studio from "./studio";
import LegacyRunner from "@/app/stories/[id]/story-runner";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const state = await getStoryState(id);
  if (!state) notFound();

  // v0.1 stories (legacy chronological segments, no studio dialogues) keep
  // their original runner — old projects stay fully usable.
  if (state.dialogues.length === 0 && state.legacySegments.length > 0) {
    return (
      <div>
        <p className="mb-4 rounded-lg border border-sky-800/60 bg-sky-950/40 px-3 py-2 text-sm text-sky-200">
          This is a v0.1 project using the legacy chronological pipeline. It keeps working here. To upgrade it
          to character-wise Master Reels, open it in the studio after re-parsing the script below.
        </p>
        <LegacyRunner
          storyId={state.story.id}
          title={state.story.title}
          initial={state.legacySegments.map((s) => ({
            id: s.id,
            position: s.position,
            speakers: s.speakers,
            text: s.text,
            charCount: s.charCount,
            status: s.status === "generating" ? "pending" : s.status,
            error: s.error,
          }))}
        />
      </div>
    );
  }
  return <Studio storyId={id} initial={state as never} />;
}

import { notFound } from "next/navigation";
import { getStoryState } from "@/lib/story-service";
import Studio from "./studio";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const state = await getStoryState(id);
  if (!state) notFound();
  return <Studio storyId={id} initial={state as never} />;
}

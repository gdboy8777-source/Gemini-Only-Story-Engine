import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Legacy URL — the studio workspace lives at /projects/[id]. */
export default async function LegacyStoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/projects/${id}`);
}

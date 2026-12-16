import Link from "next/link";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { stories } from "@/db/schema";
import NewStoryForm from "./new-story-form";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const rows = await db.select().from(stories).orderBy(desc(stories.createdAt));
  const keyConfigured = Boolean(process.env.GEMINI_API_KEY);

  return (
    <div className="grid gap-8 lg:grid-cols-[2fr_1fr]">
      <section>
        <h1 className="text-2xl font-semibold">New story</h1>
        <p className="mt-1 text-sm text-slate-400">
          Write a script using <code className="text-sky-300">Name: dialogue</code> lines. Lines
          without a speaker are read by the Narrator. Add directions with{" "}
          <code className="text-sky-300">Name (whispering): text</code>.
        </p>
        {!keyConfigured && (
          <p className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
            <strong>GEMINI_API_KEY</strong> is not set on the server. You can parse and group
            scripts, but audio generation will fail until the key is configured.
          </p>
        )}
        <NewStoryForm />
      </section>
      <aside>
        <h2 className="text-lg font-semibold">Your stories</h2>
        <ul className="mt-3 space-y-2">
          {rows.length === 0 && <li className="text-sm text-slate-500">No stories yet.</li>}
          {rows.map((s) => (
            <li key={s.id}>
              <Link
                href={`/stories/${s.id}`}
                className="block rounded-lg border border-slate-800 bg-slate-900 px-4 py-3 hover:border-sky-500"
              >
                <div className="font-medium">{s.title}</div>
                <div className="text-xs text-slate-500">{s.createdAt.toLocaleString()}</div>
              </Link>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

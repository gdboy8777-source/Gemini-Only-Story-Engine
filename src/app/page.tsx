import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { segments, stories } from "@/db/schema";
import { geminiConfigured } from "@/lib/gemini";
import NewStoryForm from "./new-story-form";
import { card } from "./ui";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const rows = await db.select().from(stories).orderBy(desc(stories.updatedAt));
  const counts = await db
    .select({
      storyId: segments.storyId,
      total: sql<number>`count(*)::int`,
      done: sql<number>`count(*) filter (where ${segments.status} = 'done')::int`,
    })
    .from(segments)
    .groupBy(segments.storyId);
  const progress = new Map(counts.map((c) => [c.storyId, c]));
  const keyConfigured = await geminiConfigured();

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-indigo-500/20 bg-gradient-to-br from-indigo-500/10 via-slate-900/60 to-violet-500/10 p-6">
        <h1 className="text-2xl font-bold sm:text-3xl">Turn your script into a voiced audio story</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-300">
          Write a script, give every character a Gemini voice, press one button – and download the finished audio.
        </p>
        <ol className="mt-5 grid gap-3 text-sm sm:grid-cols-4">
          {[
            ["1", "Connect key", "Free Gemini API key in Settings"],
            ["2", "Write script", "Name: dialogue"],
            ["3", "Pick voices", "Preview each character"],
            ["4", "Generate & download", "One WAV file"],
          ].map(([n, t, d]) => (
            <li key={n} className="flex gap-3 rounded-xl bg-slate-950/50 p-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-indigo-500 text-xs font-bold">{n}</span>
              <span>
                <span className="block font-semibold">{t}</span>
                <span className="text-xs text-slate-400">{d}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      {!keyConfigured && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
          <span>
            <strong>Step 1:</strong> no Gemini API key is connected yet. You can write and preview scripts, but audio needs a key.
          </span>
          <Link href="/settings" className="rounded-lg bg-amber-500 px-4 py-2 font-semibold text-slate-950 hover:bg-amber-400">
            Connect API key →
          </Link>
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[2fr_1fr]">
        <section>
          <h2 className="mb-3 text-xl font-semibold">New story</h2>
          <NewStoryForm />
        </section>
        <aside>
          <h2 className="mb-3 text-xl font-semibold">Your stories</h2>
          <ul className="space-y-2">
            {rows.length === 0 && <li className={`${card} text-sm text-slate-400`}>No stories yet. Your first one will appear here.</li>}
            {rows.map((s) => {
              const p = progress.get(s.id);
              const pct = p && p.total ? Math.round((p.done / p.total) * 100) : 0;
              return (
                <li key={s.id}>
                  <Link href={`/stories/${s.id}`} className="block rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3 transition hover:border-indigo-400">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{s.title}</span>
                      <span className={`text-xs ${pct === 100 ? "text-emerald-400" : "text-slate-400"}`}>{pct === 100 ? "✔ ready" : `${pct}%`}</span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded bg-slate-800">
                      <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="mt-1.5 text-xs text-slate-500">
                      {p ? `${p.done}/${p.total} parts · ` : ""}
                      {s.updatedAt.toLocaleString()}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </aside>
      </div>
    </div>
  );
}

import Link from "next/link";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { stories } from "@/db/schema";
import NewStoryForm from "./new-story-form";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const rows = await db.select().from(stories).orderBy(desc(stories.createdAt)).catch(() => []);
  const keyConfigured = Boolean(process.env.GEMINI_API_KEY);

  return (
    <div className="grid gap-8 lg:grid-cols-[2fr_1fr]">
      <section>
        <h1 className="text-2xl font-semibold">AI Story Voice Production Studio</h1>
        <p className="mt-1 text-sm text-slate-400">
          Paste a story, review characters, pick voices, generate one Master Voice Reel per character,
          and let the engine segment and assemble the final story in its original order.{" "}
          <code className="text-sky-300">Name (emotion, delivery): dialogue</code> lines are dialogue; plain
          lines are narration (English or Bengali).
        </p>
        {!keyConfigured && (
          <p className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
            <strong>GEMINI_API_KEY</strong> is not set on the server. Parsing, planning and segmentation work
            without it; audio generation and voice previews need a key (free at{" "}
            <a className="underline" href="https://aistudio.google.com/apikey">
              aistudio.google.com/apikey
            </a>
            , put it in <code>.env</code>).
          </p>
        )}
        <NewStoryForm />
      </section>
      <aside>
        <h2 className="text-lg font-semibold">Your projects</h2>
        <ul className="mt-3 space-y-2">
          {rows.length === 0 && <li className="text-sm text-slate-500">No projects yet — create your first story.</li>}
          {rows.map((s) => (
            <li key={s.id}>
              <Link
                href={`/projects/${s.id}`}
                className="block rounded-lg border border-slate-800 bg-slate-900 px-4 py-3 hover:border-sky-500"
              >
                <div className="font-medium">{s.title}</div>
                <div className="text-xs text-slate-500">{s.createdAt.toLocaleString()}</div>
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-6 rounded-lg border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-400">
          <p className="font-semibold text-slate-300">The pipeline</p>
          <p className="mt-2">
            <strong className="text-sky-300">Generate by character.</strong> Each voice stays identical across
            all of a character&apos;s dialogue.
          </p>
          <p className="mt-1">
            <strong className="text-sky-300">Segment by dialogue.</strong> Reels are split on real audio
            boundaries — never crude word-timing guesses.
          </p>
          <p className="mt-1">
            <strong className="text-sky-300">Assemble by original story order.</strong> The final story follows
            your script exactly.
          </p>
        </div>
      </aside>
    </div>
  );
}

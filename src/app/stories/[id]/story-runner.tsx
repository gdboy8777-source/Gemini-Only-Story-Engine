"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Seg = {
  id: number;
  position: number;
  speakers: string[];
  text: string;
  charCount: number;
  status: string;
  error: string | null;
};

const badge: Record<string, string> = {
  pending: "bg-slate-800 text-slate-300",
  generating: "bg-sky-900 text-sky-200 animate-pulse",
  done: "bg-emerald-900 text-emerald-200",
  failed: "bg-red-900 text-red-200",
};

export default function StoryRunner({
  storyId,
  title,
  initial,
}: {
  storyId: number;
  title: string;
  initial: Seg[];
}) {
  const router = useRouter();
  const [segs, setSegs] = useState<Seg[]>(initial);
  const [running, setRunning] = useState(false);
  const cancel = useRef(false);

  const update = (id: number, change: Partial<Seg>) =>
    setSegs((s) => s.map((x) => (x.id === id ? { ...x, ...change } : x)));

  async function generateOne(seg: Seg) {
    update(seg.id, { status: "generating", error: null });
    try {
      const res = await fetch(`/api/segments/${seg.id}/generate`, { method: "POST" });
      const json = await res.json();
      update(seg.id, { status: json.status ?? "failed", error: json.error ?? null });
    } catch (e) {
      update(seg.id, { status: "failed", error: e instanceof Error ? e.message : "Network error" });
    }
  }

  // Sequential queue: strictly one Gemini request at a time, in script order.
  async function runQueue(onlyFailed = false) {
    cancel.current = false;
    setRunning(true);
    for (const seg of segs) {
      if (cancel.current) break;
      const wanted = onlyFailed ? seg.status === "failed" : seg.status !== "done";
      if (wanted) await generateOne(seg);
    }
    setRunning(false);
  }

  async function remove() {
    if (!confirm("Delete this story and its audio?")) return;
    await fetch(`/api/stories/${storyId}`, { method: "DELETE" });
    router.push("/");
    router.refresh();
  }

  const done = segs.filter((s) => s.status === "done").length;
  const failed = segs.filter((s) => s.status === "failed").length;
  const pct = segs.length ? Math.round((done / segs.length) * 100) : 0;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <div className="flex flex-wrap gap-2 text-sm">
          {!running ? (
            <button onClick={() => runQueue()} className="rounded bg-sky-600 px-4 py-2 font-medium hover:bg-sky-500">
              ▶ Generate {done > 0 ? "remaining" : "all"}
            </button>
          ) : (
            <button
              onClick={() => (cancel.current = true)}
              className="rounded bg-amber-600 px-4 py-2 font-medium hover:bg-amber-500"
            >
              ■ Stop after current
            </button>
          )}
          {failed > 0 && !running && (
            <button onClick={() => runQueue(true)} className="rounded border border-red-500 px-4 py-2 text-red-300">
              Retry failed ({failed})
            </button>
          )}
          {done > 0 && (
            <a
              href={`/api/stories/${storyId}/audio`}
              className="rounded border border-emerald-500 px-4 py-2 text-emerald-300 hover:bg-emerald-500/10"
            >
              ⬇ Download WAV
            </a>
          )}
          <button onClick={remove} className="rounded border border-slate-700 px-4 py-2 text-slate-400 hover:text-red-300">
            Delete
          </button>
        </div>
      </div>

      <div className="mt-4 h-2 overflow-hidden rounded bg-slate-800">
        <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-xs text-slate-400">
        {done}/{segs.length} segments generated
      </p>

      <ol className="mt-6 space-y-3">
        {segs.map((s) => (
          <li key={s.id} className="rounded-lg border border-slate-800 bg-slate-900 p-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-300">#{s.position + 1}</span>
              <span className="text-sky-300">{s.speakers.join(" + ")}</span>
              <span className="text-slate-500">{s.charCount} chars</span>
              <span className={`rounded px-2 py-0.5 ${badge[s.status] ?? badge.pending}`}>{s.status}</span>
              {!running && s.status !== "generating" && (
                <button onClick={() => generateOne(s)} className="text-slate-400 underline hover:text-white">
                  {s.status === "done" ? "regenerate" : "generate"}
                </button>
              )}
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm text-slate-300">{s.text}</p>
            {s.status === "done" && (
              <audio controls preload="none" className="mt-3 h-9 w-full" src={`/api/segments/${s.id}/audio?v=${done}`} />
            )}
            {s.error && <p className="mt-2 text-xs text-red-400">{s.error}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

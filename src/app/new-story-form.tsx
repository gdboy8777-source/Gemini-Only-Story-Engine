"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { parseScript } from "@/lib/parser";
import { groupLines } from "@/lib/grouping";

const SAMPLE = `The lighthouse stood alone against the storm.
Mara (nervously): Did you hear that? Something is out there.
Tobias: It's only the wind, Mara. It's always the wind.
Mara: The wind doesn't knock.
Narrator: Three slow knocks echoed through the tower.`;

export default function NewStoryForm() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [script, setScript] = useState(SAMPLE);
  const [maxChars, setMaxChars] = useState(1500);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = useMemo(() => {
    const lines = parseScript(script);
    return { lines: lines.length, groups: groupLines(lines, { maxChars, maxSpeakers: 2 }) };
  }, [script, maxChars]);

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, script, maxChars }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error ?? "Failed to create story");
      setBusy(false);
      return;
    }
    router.push(`/stories/${json.id}`);
  }

  return (
    <div className="mt-6 space-y-4">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Story title"
        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 outline-none focus:border-sky-500"
      />
      <textarea
        value={script}
        onChange={(e) => setScript(e.target.value)}
        rows={14}
        spellCheck={false}
        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-sm outline-none focus:border-sky-500"
      />
      <div className="flex flex-wrap items-center gap-4 text-sm text-slate-300">
        <label className="flex items-center gap-2">
          Max characters per request
          <input
            type="number"
            min={200}
            max={4000}
            step={100}
            value={maxChars}
            onChange={(e) => setMaxChars(Number(e.target.value))}
            className="w-24 rounded border border-slate-700 bg-slate-900 px-2 py-1"
          />
        </label>
        <span>
          {preview.lines} lines → <strong className="text-sky-300">{preview.groups.length}</strong>{" "}
          Gemini requests
        </span>
      </div>
      <div className="max-h-56 space-y-2 overflow-auto rounded-lg border border-slate-800 bg-slate-900/60 p-3">
        {preview.groups.map((g) => (
          <div key={g.position} className="text-xs">
            <span className="mr-2 rounded bg-slate-800 px-2 py-0.5 text-sky-300">
              #{g.position + 1} · {g.speakers.join(" + ")} · {g.charCount} chars
            </span>
            <span className="text-slate-400">{g.text.slice(0, 90)}…</span>
          </div>
        ))}
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <button
        onClick={submit}
        disabled={busy}
        className="rounded-lg bg-sky-600 px-5 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
      >
        {busy ? "Creating…" : "Parse, group & create story"}
      </button>
    </div>
  );
}

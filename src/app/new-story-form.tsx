"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { parseScriptDetailed } from "@/lib/parser";

const SAMPLE = `সেদিন বিকেলে গ্রামের আকাশটা অন্ধকার হয়ে এসেছিল।
Rahim (curious, whispering): করিম, তুমি এখানে কী করছ?
Karim: আমি তোমার জন্য অপেক্ষা করছিলাম।
রহিম কথাটা শুনে কিছুক্ষণ চুপ করে রইল।
Rahim (angry): তুমি আমাকে আগে বলোনি কেন?
Karim (nervous): আমি ভয়ে কাউকে কিছু বলতে পারিনি।
হঠাৎ দূরে একটা অদ্ভুত শব্দ শোনা গেল।
Rahim (terrified, shouting): করিম! পালাও!
Karim (laughing while speaking): হাহাহা! তুমি এত ভয় পেয়ে গেলে?`;

export default function NewStoryForm() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [script, setScript] = useState(SAMPLE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = parseScriptDetailed(script);

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, script }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error ?? "Failed to create story");
      setBusy(false);
      return;
    }
    router.push(`/projects/${json.id}`);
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
        <span>
          <strong className="text-sky-300">{preview.dialogues.length}</strong> dialogues ·{" "}
          <strong className="text-sky-300">{preview.speakers.length}</strong> speakers (
          {preview.speakers.map((s) => s.name).join(", ") || "—"})
        </span>
        {preview.issues.length > 0 && (
          <span className="text-amber-300">{preview.issues.length} line(s) need review after parsing</span>
        )}
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <button
        onClick={submit}
        disabled={busy}
        className="rounded-lg bg-sky-600 px-5 py-2 font-medium text-white hover:bg-sky-500 disabled:opacity-50"
      >
        {busy ? "Creating…" : "Create project & open studio"}
      </button>
    </div>
  );
}

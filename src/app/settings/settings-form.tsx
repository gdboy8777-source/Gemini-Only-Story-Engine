"use client";

import { useEffect, useState } from "react";
import { btnGhost, btnPrimary, card, input } from "../ui";

type Model = { id: string; name: string; description: string };
type State = {
  model: string;
  gapSeconds: number;
  normalize: boolean;
  delaySeconds: number;
  models: Model[];
  keySource: "environment" | "saved" | null;
  keyHint: string | null;
};

export default function SettingsForm() {
  const [s, setS] = useState<State | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/settings").then((r) => r.json()).then(setS);
  }, []);

  if (!s) return <p className="mt-6 text-sm text-slate-400">Loading…</p>;

  async function put(body: Record<string, unknown>) {
    const res = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json();
    if (res.ok) setS(json);
    return res.ok;
  }

  async function save() {
    setBusy(true);
    const ok = await put({ model: s!.model, gapSeconds: s!.gapSeconds, delaySeconds: s!.delaySeconds, normalize: s!.normalize, ...(apiKey.trim() ? { apiKey } : {}) });
    setApiKey("");
    setNote(ok ? { ok: true, text: "Settings saved." } : { ok: false, text: "Could not save the settings." });
    setBusy(false);
  }

  async function test() {
    setBusy(true);
    setNote({ ok: true, text: "Testing with a tiny request…" });
    if (apiKey.trim()) await put({ apiKey });
    setApiKey("");
    const res = await fetch("/api/settings/test", { method: "POST" });
    const json = await res.json();
    setNote({ ok: json.ok, text: (json.ok ? "✔ " : "✖ ") + json.message });
    setBusy(false);
  }

  async function removeKey() {
    await put({ apiKey: "" });
    setNote({ ok: true, text: "Saved key removed." });
  }

  const current = s.models.find((m) => m.id === s.model);

  return (
    <div className="mt-6 space-y-5">
      <section className={`${card} space-y-3`}>
        <h2 className="text-lg font-semibold">1. Gemini API key</h2>
        <p className="text-sm text-slate-400">
          Get a free key at{" "}
          <a className="text-indigo-300 underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>, paste it
          below and press “Test &amp; save”. The key stays on this computer and is never shown in the browser again.
        </p>
        <p className="text-sm">
          Status:{" "}
          {s.keySource === "environment" ? <span className="text-emerald-300">✔ using the GEMINI_API_KEY from your .env file</span>
            : s.keySource === "saved" ? <span className="text-emerald-300">✔ a key is saved (ends with {s.keyHint})</span>
            : <span className="text-amber-300">no key yet</span>}
        </p>
        <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Paste your API key here" className={input} />
        <div className="flex flex-wrap gap-2">
          <button onClick={test} disabled={busy || (!apiKey.trim() && !s.keySource)} className={btnPrimary}>Test &amp; save</button>
          {s.keySource === "saved" && <button onClick={removeKey} className={btnGhost}>Remove saved key</button>}
        </div>
      </section>

      <section className={`${card} space-y-4`}>
        <h2 className="text-lg font-semibold">2. Voice model &amp; audio</h2>
        <label className="block text-sm text-slate-300">Model
          <select value={s.model} onChange={(e) => setS({ ...s, model: e.target.value })} className={`${input} mt-1`}>
            {s.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <span className="mt-1 block text-xs text-slate-500">{current?.description}</span>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm text-slate-300">Pause between parts (seconds)
            <input type="number" min={0} max={5} step={0.1} value={s.gapSeconds} onChange={(e) => setS({ ...s, gapSeconds: Number(e.target.value) })} className={`${input} mt-1`} />
          </label>
          <label className="block text-sm text-slate-300">Wait between requests (seconds)
            <input type="number" min={0} max={60} step={0.5} value={s.delaySeconds} onChange={(e) => setS({ ...s, delaySeconds: Number(e.target.value) })} className={`${input} mt-1`} />
            <span className="mt-1 block text-xs text-slate-500">Free keys have low per-minute limits. Raise this if you see rate-limit messages.</span>
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={s.normalize} onChange={(e) => setS({ ...s, normalize: e.target.checked })} />
          Normalize volume when downloading (all voices equally loud)
        </label>
        <button onClick={save} disabled={busy} className={btnPrimary}>Save settings</button>
      </section>

      {note && <p className={`rounded-lg p-3 text-sm ${note.ok ? "bg-emerald-950/50 text-emerald-300" : "bg-red-950/60 text-red-300"}`}>{note.text}</p>}
    </div>
  );
}

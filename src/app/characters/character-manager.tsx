"use client";

import { useRef, useState } from "react";
import { VOICE_INFOS, voiceLabel } from "@/lib/voices";
import { btnGhost, btnPrimary, card, input } from "../ui";

type Row = { id: number; name: string; voice: string; style: string };

export default function CharacterManager({ initial }: { initial: Row[] }) {
  const [rows, setRows] = useState<Row[]>(initial);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [voice, setVoice] = useState("Kore");
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const patch = (id: number, change: Partial<Row>) => setRows((r) => r.map((x) => (x.id === id ? { ...x, ...change } : x)));

  async function save(row: Row) {
    const res = await fetch(`/api/characters/${row.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voice: row.voice, style: row.style }),
    });
    setNote(res.ok ? { ok: true, text: `Saved ${row.name}.` } : { ok: false, text: "Could not save." });
  }

  async function preview(row: Row) {
    setPlaying(row.id);
    setNote(null);
    try {
      const res = await fetch("/api/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice: row.voice, style: row.style, text: `Hello, I am ${row.name}. This is how I sound in your story.` }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Preview failed");
      const url = URL.createObjectURL(await res.blob());
      audioRef.current?.pause();
      audioRef.current = new Audio(url);
      await audioRef.current.play();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Preview failed" });
    } finally {
      setPlaying(null);
    }
  }

  async function remove(row: Row) {
    if (!confirm(`Remove ${row.name} from the library? (It is re-added automatically when a script uses it.)`)) return;
    await fetch(`/api/characters/${row.id}`, { method: "DELETE" });
    setRows((r) => r.filter((x) => x.id !== row.id));
  }

  async function add() {
    const res = await fetch("/api/characters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, voice }),
    });
    const json = await res.json();
    if (!res.ok) return setNote({ ok: false, text: json.error ?? "Could not add." });
    setRows((r) => [...r, { id: json.id, name: json.name, voice: json.voice, style: "" }].sort((a, b) => a.name.localeCompare(b.name)));
    setName("");
    setNote({ ok: true, text: `Added ${json.name}.` });
  }

  const voiceOptions = VOICE_INFOS.map((v) => (
    <option key={v.name} value={v.name}>{voiceLabel(v.name)}</option>
  ));

  return (
    <div className="mt-6 space-y-4">
      {note && <p className={`rounded-lg p-3 text-sm ${note.ok ? "bg-emerald-950/50 text-emerald-300" : "bg-red-950/60 text-red-300"}`}>{note.text}</p>}

      <div className={`${card} flex flex-wrap items-end gap-3`}>
        <label className="flex-1 text-xs text-slate-400">New character
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Mara" className={`${input} mt-1`} maxLength={80} />
        </label>
        <label className="text-xs text-slate-400">Voice
          <select value={voice} onChange={(e) => setVoice(e.target.value)} className={`${input} mt-1`}>{voiceOptions}</select>
        </label>
        <button onClick={add} disabled={!name.trim()} className={btnPrimary}>＋ Add</button>
      </div>

      {rows.length === 0 && <p className={`${card} text-sm text-slate-400`}>No characters yet. Create a story and its speakers appear here automatically.</p>}

      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className={`${card} grid items-center gap-3 md:grid-cols-[160px_260px_1fr_auto]`}>
            <span className="truncate font-semibold" title={r.name}>🎭 {r.name}</span>
            <select
              value={r.voice}
              onChange={(e) => { const next = { ...r, voice: e.target.value }; patch(r.id, { voice: e.target.value }); save(next); }}
              className={input}
            >{voiceOptions}</select>
            <input
              value={r.style}
              onChange={(e) => patch(r.id, { style: e.target.value })}
              onBlur={() => save(r)}
              placeholder="How they speak (optional): warmly and slowly"
              className={input}
            />
            <div className="flex gap-2">
              <button onClick={() => preview(r)} disabled={playing === r.id} className={btnGhost} title="Hear this voice (one short request)">{playing === r.id ? "…" : "▶"}</button>
              <button onClick={() => remove(r)} className={btnGhost} title="Remove">🗑</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

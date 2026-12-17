"use client";

import { useState } from "react";
import { GEMINI_VOICES } from "@/lib/voices";

type Row = { id: number; name: string; voice: string; style: string | null };

const input =
  "rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm outline-none focus:border-sky-500";

export default function CharacterManager({ initial }: { initial: Row[] }) {
  const [rows, setRows] = useState<Row[]>(initial);
  const [name, setName] = useState("");
  const [voice, setVoice] = useState("Kore");
  const [style, setStyle] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setError(null);
    const res = await fetch("/api/characters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, voice, style }),
    });
    const json = await res.json();
    if (!res.ok) return setError(json.error ?? "Failed");
    setRows((r) => [...r, json].sort((a, b) => a.name.localeCompare(b.name)));
    setName("");
    setStyle("");
  }

  async function save(row: Row) {
    const res = await fetch(`/api/characters/${row.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voice: row.voice, style: row.style }),
    });
    if (!res.ok) setError("Could not save changes.");
  }

  async function remove(id: number) {
    await fetch(`/api/characters/${id}`, { method: "DELETE" });
    setRows((r) => r.filter((x) => x.id !== id));
  }

  function patch(id: number, change: Partial<Row>) {
    setRows((r) => r.map((x) => (x.id === id ? { ...x, ...change } : x)));
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-800 bg-slate-900 p-4">
        <label className="text-xs text-slate-400">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} className={`${input} mt-1 block`} />
        </label>
        <label className="text-xs text-slate-400">
          Voice
          <select value={voice} onChange={(e) => setVoice(e.target.value)} className={`${input} mt-1 block`}>
            {GEMINI_VOICES.map((v) => (
              <option key={v.name} value={v.name}>{v.name} — {v.description}</option>
            ))}
          </select>
        </label>
        <label className="grow text-xs text-slate-400">
          Style (optional)
          <input value={style} onChange={(e) => setStyle(e.target.value)} className={`${input} mt-1 block w-full`} />
        </label>
        <button onClick={add} className="rounded bg-sky-600 px-4 py-1.5 text-sm font-medium hover:bg-sky-500">
          Add character
        </button>
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-slate-500">
          <tr>
            <th className="py-2">Character</th>
            <th>Voice</th>
            <th>Style</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-slate-800">
              <td className="py-2 font-medium">{r.name}</td>
              <td>
                <select
                  value={r.voice}
                  onChange={(e) => patch(r.id, { voice: e.target.value })}
                  onBlur={() => save(r)}
                  className={input}
                >
                  {GEMINI_VOICES.map((v) => (
                    <option key={v.name} value={v.name}>{v.name}</option>
                  ))}
                </select>
              </td>
              <td>
                <input
                  value={r.style ?? ""}
                  onChange={(e) => patch(r.id, { style: e.target.value })}
                  onBlur={() => save(r)}
                  placeholder="e.g. warmly and slowly"
                  className={`${input} w-full`}
                />
              </td>
              <td className="text-right">
                <button onClick={() => remove(r.id)} className="text-xs text-red-400 hover:text-red-300">
                  Delete
                </button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="py-6 text-slate-500">
                No characters yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

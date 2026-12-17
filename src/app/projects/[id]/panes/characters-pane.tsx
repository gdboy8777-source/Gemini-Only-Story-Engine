"use client";

/** Character & Voice Studio: profiles, previews, comparison, locking. */

import { useState } from "react";
import { Badge, btn, EmptyState, Err, input, Ok, Panel } from "../ui";
import { GEMINI_VOICES } from "@/lib/voices";

type Props = {
  state: any;
  refresh: () => Promise<void>;
  run: (fn: () => Promise<Response>, msg?: string) => Promise<any>;
  busy: boolean;
};

const PREVIEW_KEYS = [
  { key: "compare", label: "Compare (fixed text)" },
  { key: "normal", label: "Normal" },
  { key: "emotional", label: "Emotional" },
  { key: "whisper", label: "Whisper" },
  { key: "sad", label: "Sad" },
  { key: "excited", label: "Excited" },
];

const BASE_VOICES: [string, string, string][] = GEMINI_VOICES.map((v) => [
  v.name,
  v.description,
  v.gender === "female" ? "Female" : v.gender === "male" ? "Male" : "Neutral",
]);

export default function CharactersPane({ state, refresh, run, busy }: Props) {
  const [preview, setPreview] = useState<Record<string, string>>({});
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [extVoices, setExtVoices] = useState<any[] | null>(null);
  const [extSearch, setExtSearch] = useState("");
  const [extGender, setExtGender] = useState("");
  const [extBusy, setExtBusy] = useState(false);
  const [extErr, setExtErr] = useState<string | null>(null);

  const generatePreview = async (voiceId: string, modelId: string, key: string, language?: string) => {
    setPreviewErr(null);
    const res = await fetch("/api/voices/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voiceId, modelId, previewKey: key, language }),
    });
    const json = await res.json();
    if (!res.ok) {
      setPreviewErr(json.error ?? "Preview failed");
      return;
    }
    setPreview((p) => ({ ...p, [`${voiceId}:${key}`]: json.url }));
  };

  const saveProfile = (id: number, body: Record<string, unknown>) =>
    run(
      () =>
        fetch(`/api/stories/${state.story.id}/characters/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      "Voice profile saved.",
    );

  const fetchExtended = async () => {
    setExtBusy(true);
    setExtErr(null);
    try {
      const params = new URLSearchParams({ search: extSearch, pageSize: "50" });
      if (extGender) params.set("gender", extGender);
      const res = await fetch(`/api/voices/extended?${params}`);
      const json = await res.json();
      if (!res.ok) setExtErr(json.error ?? "Fetch failed");
      else setExtVoices(json.voices);
    } finally {
      setExtBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Panel
        title="Character voice profiles"
        hint="A fixed voice name is not a guarantee of identical acoustics — the profile pins voice ID, model and settings. Approved assignments are locked and never change automatically."
      >
        {state.characters.length === 0 ? (
          <EmptyState title="No characters yet" body="Parse a script first — speakers appear here automatically." />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {state.characters.map((c: any) => (
              <div key={c.id} className="rounded-xl border border-slate-800 bg-slate-950/50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-slate-100">{c.name}</strong>
                  <span className="text-xs text-slate-500">
                    {c.dialogueCount} line{c.dialogueCount === 1 ? "" : "s"} · id: {c.characterId}
                  </span>
                  {c.locked && <Badge status="approved" />}
                  {!c.locked && c.approved && <Badge status="approved" />}
                  {!c.approved && <Badge status="needs_review" />}
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <label className="text-xs text-slate-400">
                    Voice
                    <select
                      value={c.voiceId ?? ""}
                      className={`${input} mt-1 w-full`}
                      onChange={(e) => saveProfile(c.id, { voiceId: e.target.value, force: Boolean(c.locked) })}
                      disabled={c.locked}
                    >
                      <option value="">— assign a voice —</option>
                      {BASE_VOICES.map(([n, d, g]) => (
                        <option key={n} value={n}>
                          {n} — {d} · {g}
                        </option>
                      ))}
                      {c.voiceId && !BASE_VOICES.some(([n]) => n === c.voiceId) && (
                        <option value={c.voiceId}>{c.voiceId} (custom)</option>
                      )}
                    </select>
                  </label>
                  <label className="text-xs text-slate-400">
                    TTS model
                    <select
                      value={c.modelId ?? "gemini-3.8-flash-tts"}
                      className={`${input} mt-1 w-full`}
                      onChange={(e) => saveProfile(c.id, { modelId: e.target.value, force: true })}
                    >
                      <option value="gemini-3.8-flash-tts">gemini-3.8-flash-tts</option>
                      <option value="gemini-3.8-flash-lite-tts">gemini-3.8-flash-lite-tts</option>
                      <option value="gemini-2.5-flash-preview-tts">gemini-2.5-flash-preview-tts (legacy)</option>
                    </select>
                  </label>
                  <label className="text-xs text-slate-400">
                    Language (BCP-47, optional)
                    <input
                      defaultValue={c.language ?? ""}
                      placeholder="e.g. bn — auto-detect when empty"
                      className={`${input} mt-1 w-full`}
                      onBlur={(e) => saveProfile(c.id, { language: e.target.value || null, force: true })}
                    />
                  </label>
                  <label className="text-xs text-slate-400">
                    Default delivery (optional)
                    <input
                      defaultValue={c.defaultDelivery ?? ""}
                      placeholder="e.g. warm and natural"
                      className={`${input} mt-1 w-full`}
                      onBlur={(e) => saveProfile(c.id, { defaultDelivery: e.target.value || null, force: true })}
                    />
                  </label>
                </div>

                <div className="mt-3">
                  <div className="text-xs text-slate-400">Voice preview (samples are previews, not performance guarantees)</div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {PREVIEW_KEYS.map((p) => (
                      <button
                        key={p.key}
                        disabled={busy || !c.voiceId}
                        onClick={() => generatePreview(c.voiceId, c.modelId ?? "gemini-3.8-flash-tts", p.key, c.language)}
                        className={btn.subtle}
                      >
                        ▶ {p.label}
                      </button>
                    ))}
                  </div>
                  {preview[c.voiceId] && (
                    <audio
                      controls
                      className="mt-2 h-9 w-full"
                      src={preview[`${c.voiceId}:compare`] ?? Object.values(preview)[0]}
                    />
                  )}
                  {/* playback for whichever sample was generated last for this character */}
                  {PREVIEW_KEYS.map((p) =>
                    preview[`${c.voiceId}:${p.key}`] ? (
                      <div key={p.key} className="mt-2 rounded border border-slate-800 bg-slate-900 p-2">
                        <div className="text-xs text-slate-500">{p.label}</div>
                        <audio controls className="h-9 w-full" src={preview[`${c.voiceId}:${p.key}`]} />
                      </div>
                    ) : null,
                  )}
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    onClick={() => saveProfile(c.id, { approved: true, locked: true })}
                    disabled={c.locked}
                    className={btn.good}
                  >
                    {c.locked ? "Voice locked ✓" : "Approve & lock voice"}
                  </button>
                  {c.locked && (
                    <button
                      onClick={() => {
                        if (confirm("Unlock this voice? The assignment stays, but it can be changed again.")) {
                          saveProfile(c.id, { locked: false });
                        }
                      }}
                      className={btn.subtle}
                    >
                      Unlock
                    </button>
                  )}
                  {c.locked && (
                    <button
                      onClick={() => {
                        const v = prompt("Replacement voice ID (e.g. Puck or voice_…):", c.voiceId);
                        if (v) saveProfile(c.id, { voiceId: v, force: true });
                      }}
                      className={btn.danger}
                    >
                      Replace voice…
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        <Err error={previewErr} />
        <Ok msg={notice} />
      </Panel>

      <Panel
        title="Extended Voice Library"
        hint="2,000+ curated live voices (languages, accents, personas, gender) plus your account's designed/replicated voices, fetched live via GET /v1beta/voices — the same current list Google AI Studio shows. Requires the API key."
      >
        <div className="flex flex-wrap gap-2">
          <input
            value={extSearch}
            onChange={(e) => setExtSearch(e.target.value)}
            placeholder="Search (e.g. Bangla, warm, narrator)"
            className={`${input} w-72`}
          />
          <select value={extGender} onChange={(e) => setExtGender(e.target.value)} className={`${input} w-40`}>
            <option value="">Any gender</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
            <option value="neutral">Neutral</option>
          </select>
          <button onClick={fetchExtended} disabled={extBusy} className={btn.primary}>
            {extBusy ? "Fetching…" : "Fetch live voices"}
          </button>
        </div>
        <Err error={extErr} />
        {extVoices && (
          <div className="mt-3 max-h-80 space-y-1 overflow-auto rounded border border-slate-800 p-2">
            {extVoices.length === 0 && <p className="text-sm text-slate-500">No voices matched.</p>}
            {extVoices.map((v: any) => (
              <div key={v.id} className="flex items-center justify-between gap-3 rounded bg-slate-900 px-3 py-2 text-sm">
                <div>
                  <strong>{v.displayName || v.id}</strong>{" "}
                  <span className="text-xs text-slate-500">
                    {v.languageCode} {v.accent ? `· ${v.accent}` : ""} {v.gender ? `· ${v.gender}` : ""} {v.pitch ? `· ${v.pitch}` : ""}
                  </span>
                  {v.description && <div className="text-xs text-slate-500">{v.description}</div>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <select
                    className={`${input} w-44`}
                    defaultValue=""
                    onChange={(e) => {
                      const c = state.characters.find((x: any) => String(x.id) === e.target.value);
                      if (c) saveProfile(c.id, { voiceId: v.id || v.displayName, force: true });
                      e.target.value = "";
                    }}
                  >
                    <option value="">Assign to…</option>
                    {state.characters.map((x: any) => (
                      <option key={x.id} value={String(x.id)}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

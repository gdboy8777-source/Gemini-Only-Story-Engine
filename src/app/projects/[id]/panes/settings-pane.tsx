"use client";

/** Advanced settings: model registry, request budgets, alignment, emotions. */

import { useEffect, useState } from "react";
import { btn, Err, input, Ok, Panel } from "../ui";
import DesktopKeyCard from "./desktop-key-card";

type Props = {
  state: any;
  refresh: () => Promise<void>;
  run: (fn: () => Promise<Response>, msg?: string) => Promise<any>;
  busy: boolean;
};

export default function SettingsPane({ state, refresh, run, busy }: Props) {
  const [meta, setMeta] = useState<any>(null);
  const [form, setForm] = useState<any>({});
  const [emotions, setEmotions] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const res = await fetch("/api/settings");
      const json = await res.json();
      setMeta(json);
      setForm(json.settings);
      const e = await fetch("/api/emotions");
      setEmotions(await e.json());
    })();
  }, []);

  const save = async () => {
    setError(null);
    setNotice(null);
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const json = await res.json();
    if (!res.ok) setError(json.error ?? "Save failed");
    else setNotice("Settings saved. Rebuild reel plans so request budgets take effect.");
  };

  const saveEmotion = async (key: string, style: string) => {
    await fetch("/api/emotions", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, style }),
    });
    setNotice("Emotion style updated. Rebuild reel plans to apply.");
  };

  const num = (k: string, label: string, hint?: string) => (
    <label className="text-xs text-slate-400">
      {label}
      <input
        type="number"
        value={form[k] ?? ""}
        onChange={(e) => setForm((f: any) => ({ ...f, [k]: Number(e.target.value) }))}
        className={`${input} mt-1 w-full`}
      />
      {hint && <span className="mt-0.5 block text-[10px] text-slate-600">{hint}</span>}
    </label>
  );

  return (
    <div className="space-y-6">
      <DesktopKeyCard />
      <Panel
        title="API & model configuration"
        hint="The API key is read from the server environment (GEMINI_API_KEY) and is never exposed to the browser, exports, or logs. Models are a configurable registry — availability is never assumed permanent."
      >
        <Err error={error} />
        <Ok msg={notice} />
        {meta && (
          <>
            <p className="text-sm text-slate-300">
              API key: {meta.api.keyConfigured ? (
                <span className="text-emerald-300">configured ({meta.api.keySource})</span>
              ) : (
                <span className="text-amber-300">not configured — generation and previews will fail until GEMINI_API_KEY is set in .env</span>
              )}
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="text-xs text-slate-400">
                Default TTS model
                <select
                  value={form.ttsModel ?? ""}
                  onChange={(e) => setForm((f: any) => ({ ...f, ttsModel: e.target.value }))}
                  className={`${input} mt-1 w-full`}
                >
                  {meta.modelRegistry.map((m: any) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.tier})
                    </option>
                  ))}
                </select>
                <span className="mt-0.5 block text-[10px] text-slate-600">
                  {meta.modelRegistry.find((m: any) => m.id === form.ttsModel)?.notes}
                </span>
              </label>
              {num("requestTimeoutMs", "Request timeout (ms)")}
              {num("maxAttempts", "Max attempts per job", "429 Retry-After and 5xx backoff are automatic")}
              {num("maxConcurrency", "Max concurrency", "1 = sequential (recommended on free tier)")}
              {num("maxCharsPerSection", "Max chars per reel section", "Safety margin for provider request limits")}
              {num("maxTurnsPerSection", "Max dialogues per section")}
              {num("sampleRate", "Sample rate (Hz)")}
              {num("vadThresholdDb", "Silence threshold (dBFS)", "Alignment sensitivity")}
              {num("minGapMs", "Minimum gap between turns (ms)")}
              {num("safetyMarginMs", "Boundary safety margin (ms)", "Kept inside silences — never cuts words")}
              {num("defaultGapMs", "Default pause between turns (ms)")}
              <label className="text-xs text-slate-400">
                Audio format
                <select
                  value={form.audioFormat ?? "AUDIO_WAV"}
                  onChange={(e) => setForm((f: any) => ({ ...f, audioFormat: e.target.value }))}
                  className={`${input} mt-1 w-full`}
                >
                  <option value="AUDIO_WAV">AUDIO_WAV (Gemini 3.8 default)</option>
                  <option value="AUDIO_L16">AUDIO_L16 (raw PCM)</option>
                </select>
              </label>
              <label className="text-xs text-slate-400">
                Cache policy
                <select
                  value={form.cachePolicy ?? "use"}
                  onChange={(e) => setForm((f: any) => ({ ...f, cachePolicy: e.target.value }))}
                  className={`${input} mt-1 w-full`}
                >
                  <option value="use">use cache (saves quota)</option>
                  <option value="bypass">bypass cache (force new generation)</option>
                </select>
              </label>
              <label className="text-xs text-slate-400">
                Legacy models: style mode
                <select
                  value={form.legacyStyleMode ?? "inline_hints"}
                  onChange={(e) => setForm((f: any) => ({ ...f, legacyStyleMode: e.target.value }))}
                  className={`${input} mt-1 w-full`}
                >
                  <option value="inline_hints">inline [hints] (may be read aloud on 2.5 models)</option>
                  <option value="ignore">ignore per-turn style (consistency first)</option>
                </select>
              </label>
            </div>
            <button onClick={save} disabled={busy} className={`${btn.primary} mt-4`}>
              Save settings
            </button>
          </>
        )}
      </Panel>

      <Panel
        title="Emotion & performance library"
        hint="Each emotion maps to a short provider style instruction (speech_metadata.style). Users can edit these; delivery metadata is never spoken aloud."
      >
        <div className="grid gap-2 sm:grid-cols-2">
          {emotions.map((e: any) => (
            <div key={e.key} className="rounded-lg border border-slate-800 bg-slate-900 p-2">
              <div className="text-xs text-slate-400">
                {e.label} <span className="font-mono text-slate-600">({e.key})</span>
              </div>
              <input
                defaultValue={e.style}
                className={`${input} mt-1 w-full`}
                onBlur={(ev) => ev.target.value !== e.style && saveEmotion(e.key, ev.target.value)}
              />
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

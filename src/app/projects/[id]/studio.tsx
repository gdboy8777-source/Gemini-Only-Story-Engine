"use client";

/**
 * Studio shell: Simple Mode (guided 8-step workflow) and Advanced Mode
 * (all workspace sections). Both modes drive the SAME engine — no fake
 * controls, every button performs its advertised action.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Badge, btn, Err, Ok } from "./ui";
import ScriptPane from "./panes/script-pane";
import CharactersPane from "./panes/characters-pane";
import GeneratePane from "./panes/generate-pane";
import ReelsPane from "./panes/reels-pane";
import ClipsPane from "./panes/clips-pane";
import TimelinePane from "./panes/timeline-pane";
import QcPane from "./panes/qc-pane";
import SettingsPane from "./panes/settings-pane";

export type StudioState = {
  story: { id: number; title: string; script: string; createdAt: string };
  dialogues: any[];
  characters: any[];
  reels: any[];
  clips: any[];
  progress: any[];
  jobs: any[];
  usage: any[];
  pronunciations: any[];
  final: { file: string; version: number } | null;
  assetCounts: Record<string, number>;
};

const SIMPLE_STEPS = [
  { key: "script", title: "Paste story", blurb: "Paste your script. The engine extracts every character and dialogue, keeping the original order." },
  { key: "characters", title: "Review characters & select voices", blurb: "Confirm speakers, pick and preview a voice for each character, then approve and lock the assignment." },
  { key: "generate", title: "Generate character reels", blurb: "One consolidated Master Voice Reel per character, each dialogue keeping its own emotion and delivery." },
  { key: "reels", title: "Automatic segmentation", blurb: "Each reel is aligned with its dialogue records and split into individual clips — no new TTS requests." },
  { key: "timeline", title: "Automatic story assembly", blurb: "Clips are placed back in the original chronological order and assembled into the final story." },
  { key: "clips", title: "Review & edit", blurb: "Listen to individual clips, fix boundaries, flag issues, regenerate specific dialogues, restore versions." },
  { key: "qc", title: "Quality control & export", blurb: "Run the QC report, then export the final story and the complete project." },
];

const ADV_TABS = [
  { key: "script", label: "Script Editor" },
  { key: "characters", label: "Characters & Voices" },
  { key: "generate", label: "Generation Center" },
  { key: "reels", label: "Master Reels" },
  { key: "clips", label: "Alignment & Clips" },
  { key: "timeline", label: "Timeline" },
  { key: "qc", label: "Quality Control" },
  { key: "settings", label: "Settings" },
];

export default function Studio({ storyId, initial }: { storyId: number; initial: StudioState }) {
  const [state, setState] = useState<StudioState>(initial);
  const [mode, setMode] = useState<"simple" | "advanced">("simple");
  const [tab, setTab] = useState("script");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Restore the saved mode from localStorage (external system) inside a
  // callback — React hydration must not read localStorage during render.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const saved = localStorage.getItem("studio-mode");
      if (saved === "advanced" || saved === "simple") setMode(saved);
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const switchMode = (m: "simple" | "advanced") => {
    setMode(m);
    localStorage.setItem("studio-mode", m);
  };

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/stories/${storyId}`);
    if (res.ok) setState(await res.json());
  }, [storyId]);

  // Gentle polling while any generation is running.
  const generating = useMemo(
    () => state.reels.some((r) => r.sections.some((s: any) => s.status === "generating" || s.status === "preparing")),
    [state],
  );
  useEffect(() => {
    if (!generating) return;
    const t = setInterval(refresh, 2500);
    return () => clearInterval(t);
  }, [generating, refresh]);

  const run = async (fn: () => Promise<Response>, successMsg?: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fn();
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? json.errorMessage ?? `Request failed (${res.status})`);
      else if (successMsg) setNotice(typeof json === "object" && json?.error ? json.error : successMsg);
      await refresh();
      return json;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  };

  const pane = (key: string) => {
    switch (key) {
      case "script":
        return <ScriptPane state={state} refresh={refresh} run={run} busy={busy} />;
      case "characters":
        return <CharactersPane state={state} refresh={refresh} run={run} busy={busy} />;
      case "generate":
        return <GeneratePane state={state} refresh={refresh} run={run} busy={busy} setNotice={setNotice} setError={setError} />;
      case "reels":
        return <ReelsPane state={state} refresh={refresh} run={run} busy={busy} />;
      case "clips":
        return <ClipsPane state={state} refresh={refresh} run={run} busy={busy} />;
      case "timeline":
        return <TimelinePane state={state} refresh={refresh} run={run} busy={busy} />;
      case "qc":
        return <QcPane state={state} refresh={refresh} run={run} busy={busy} />;
      case "settings":
        return <SettingsPane state={state} refresh={refresh} run={run} busy={busy} />;
      default:
        return null;
    }
  };

  const doneSections = state.reels.reduce(
    (n, r) => n + r.sections.filter((s: any) => s.status === "completed").length,
    0,
  );
  const totalSections = state.reels.reduce((n, r) => n + r.sections.length, 0);
  const pct = totalSections ? Math.round((doneSections / totalSections) * 100) : 0;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold">{state.story.title}</h1>
            <Badge status={state.final ? "completed" : generating ? "generating" : "pending"} />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {state.dialogues.length} dialogues · {state.characters.length} characters ·{" "}
            {state.clips.length} clips ·{" "}
            <Link href="/" className="underline hover:text-white">
              all projects
            </Link>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex overflow-hidden rounded border border-slate-700 text-sm">
            <button
              onClick={() => switchMode("simple")}
              className={`px-3 py-1.5 ${mode === "simple" ? "bg-sky-600 text-white" : "text-slate-300 hover:text-white"}`}
            >
              Simple Mode
            </button>
            <button
              onClick={() => switchMode("advanced")}
              className={`px-3 py-1.5 ${mode === "advanced" ? "bg-sky-600 text-white" : "text-slate-300 hover:text-white"}`}
            >
              Advanced Mode
            </button>
          </div>
          <button onClick={refresh} className={btn.subtle}>
            ↻ Refresh
          </button>
        </div>
      </div>

      {totalSections > 0 && (
        <div className="mt-4">
          <div className="h-2 overflow-hidden rounded bg-slate-800">
            <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {doneSections}/{totalSections} reel sections generated ({pct}%) — figures are real job states, never
            estimated.
          </p>
        </div>
      )}

      <Err error={error} />
      <Ok msg={notice} />

      {mode === "advanced" ? (
        <div className="mt-6">
          <nav className="flex flex-wrap gap-1 border-b border-slate-800">
            {ADV_TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`-mb-px border-b-2 px-4 py-2 text-sm ${
                  tab === t.key
                    ? "border-sky-500 text-white"
                    : "border-transparent text-slate-400 hover:text-white"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div className="mt-6">{pane(tab)}</div>
        </div>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[240px_1fr]">
          <aside>
            <ol className="space-y-1">
              {SIMPLE_STEPS.map((s, i) => {
                const active = tab === s.key || (tab === "settings" && i === 0);
                return (
                  <li key={s.key}>
                    <button
                      onClick={() => setTab(s.key)}
                      className={`w-full rounded-lg px-3 py-2 text-left text-sm ${
                        active ? "bg-sky-900/60 text-white" : "text-slate-400 hover:bg-slate-900 hover:text-white"
                      }`}
                    >
                      <span className="mr-2 text-xs text-slate-500">{i + 1}.</span>
                      {s.title}
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="mt-4 rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-400">
              {SIMPLE_STEPS.find((s) => s.key === tab)?.blurb ??
                "Advanced tools are available in Advanced Mode."}
            </p>
          </aside>
          <div>
            {tab === "settings" ? pane("settings") : pane(tab)}
            <div className="mt-6 flex justify-between">
              <button
                disabled={SIMPLE_STEPS.findIndex((s) => s.key === tab) <= 0}
                onClick={() => setTab(SIMPLE_STEPS[Math.max(0, SIMPLE_STEPS.findIndex((s) => s.key === tab) - 1)].key)}
                className={btn.subtle}
              >
                ← Previous step
              </button>
              <button
                disabled={SIMPLE_STEPS.findIndex((s) => s.key === tab) >= SIMPLE_STEPS.length - 1}
                onClick={() =>
                  setTab(SIMPLE_STEPS[Math.min(SIMPLE_STEPS.length - 1, SIMPLE_STEPS.findIndex((s) => s.key === tab) + 1)].key)
                }
                className={btn.primary}
              >
                Next step →
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

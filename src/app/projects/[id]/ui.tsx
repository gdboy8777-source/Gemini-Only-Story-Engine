"use client";

/** Small shared UI helpers for the studio panes. */

export const input =
  "rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm outline-none focus:border-sky-500 text-slate-100";

export const btn = {
  primary: "rounded bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50",
  subtle: "rounded border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:border-slate-500 hover:text-white disabled:opacity-50",
  danger: "rounded border border-red-800 px-3 py-1.5 text-sm text-red-300 hover:bg-red-900/30 disabled:opacity-50",
  good: "rounded border border-emerald-600 px-3 py-1.5 text-sm text-emerald-300 hover:bg-emerald-900/30 disabled:opacity-50",
};

export const badge: Record<string, string> = {
  not_started: "bg-slate-800 text-slate-400",
  pending: "bg-slate-800 text-slate-300",
  waiting: "bg-slate-800 text-slate-300",
  preparing: "bg-sky-900 text-sky-200",
  generating: "bg-sky-900 text-sky-200 animate-pulse",
  receiving_audio: "bg-sky-900 text-sky-200 animate-pulse",
  validating: "bg-sky-900 text-sky-200",
  aligning: "bg-indigo-900 text-indigo-200",
  segmenting: "bg-indigo-900 text-indigo-200",
  segmented: "bg-indigo-900 text-indigo-200",
  completed: "bg-emerald-900 text-emerald-200",
  done: "bg-emerald-900 text-emerald-200",
  approved: "bg-emerald-900 text-emerald-200",
  failed: "bg-red-900 text-red-200",
  needs_review: "bg-amber-900 text-amber-200",
  needs_correction: "bg-amber-900 text-amber-200",
  cancelled: "bg-slate-800 text-slate-400",
  paused: "bg-amber-900 text-amber-200",
  parsed: "bg-slate-800 text-slate-300",
  verified: "bg-emerald-900 text-emerald-200",
  suggested: "bg-amber-900 text-amber-200",
  estimated: "bg-orange-900 text-orange-200",
  manual: "bg-indigo-900 text-indigo-200",
};

export function Badge({ status }: { status: string }) {
  return (
    <span className={`inline-block rounded px-2 py-0.5 text-xs ${badge[status] ?? badge.not_started}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function Panel({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
      <h2 className="text-lg font-semibold text-slate-100">{title}</h2>
      {hint && <p className="mt-1 text-sm text-slate-400">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-700 p-8 text-center">
      <p className="font-medium text-slate-300">{title}</p>
      <p className="mt-1 text-sm text-slate-500">{body}</p>
    </div>
  );
}

export function AudioPlayer({ src, label }: { src: string; label?: string }) {
  return (
    <div className="mt-2">
      {label && <div className="mb-1 text-xs text-slate-500">{label}</div>}
      <audio controls preload="none" className="h-9 w-full" src={src} />
    </div>
  );
}

export function Err({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className="mt-2 rounded border border-red-800/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">{error}</p>
  );
}

export function Ok({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return (
    <p className="mt-2 rounded border border-emerald-800/60 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-300">{msg}</p>
  );
}

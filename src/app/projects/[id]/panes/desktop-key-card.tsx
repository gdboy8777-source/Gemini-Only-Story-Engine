"use client";

/**
 * Desktop-app API key management (native Windows build only).
 * Renders nothing in the regular web deployment — it activates only when the
 * GeminiStoryStudio desktop shell injects the `geminiDesktop` bridge.
 * Keys are stored with Windows DPAPI (Electron safeStorage / CryptProtectData)
 * and survive upgrades and reinstalls for the same Windows user.
 */

import { useEffect, useState } from "react";

type Bridge = {
  keyStatus: () => Promise<{ hasKey: boolean; encryptionAvailable: boolean; storage: string }>;
  saveKey: (key: string) => Promise<{ ok: boolean; error?: string }>;
  clearKey: () => Promise<{ ok: boolean }>;
};

export default function DesktopKeyCard() {
  const [bridge, setBridge] = useState<Bridge | null>(null);
  const [status, setStatus] = useState<{ hasKey: boolean; encryptionAvailable: boolean; storage: string } | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    // Read the desktop bridge (external system) inside a callback, not
    // synchronously in the effect body.
    const id = requestAnimationFrame(() => {
      const b = (window as unknown as { geminiDesktop?: Bridge }).geminiDesktop;
      if (!b) return;
      setBridge(b);
      b.keyStatus().then(setStatus).catch(() => setErr("Could not reach the desktop shell."));
    });
    return () => cancelAnimationFrame(id);
  }, []);

  if (!bridge) return null;

  const save = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    const res = await bridge.saveKey(key);
    setBusy(false);
    if (!res.ok) {
      setErr(res.error ?? "Could not save the key.");
      return;
    }
    setKey("");
    setMsg("Key saved with Windows DPAPI encryption. The studio backend restarted and is ready.");
    setStatus(await bridge.keyStatus());
  };

  const clear = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    await bridge.clearKey();
    setBusy(false);
    setMsg("Stored key removed. The studio backend restarted.");
    setStatus(await bridge.keyStatus());
  };

  return (
    <div className="rounded-lg border border-sky-800/60 bg-sky-950/30 p-4">
      <h3 className="text-sm font-semibold text-sky-200">Windows desktop app — Gemini API key</h3>
      <p className="mt-1 text-xs text-slate-400">
        Stored with {status?.storage ?? "Windows DPAPI"} — encrypted for your Windows account only. It survives
        app upgrades and reinstalls and never leaves this computer.
      </p>
      <p className="mt-2 text-sm text-slate-300">
        Status:{" "}
        {status?.hasKey ? (
          <span className="text-emerald-300">a key is stored and active</span>
        ) : (
          <span className="text-amber-300">no key stored yet — get a free one at aistudio.google.com/apikey</span>
        )}
        {!status?.encryptionAvailable && (
          <span className="ml-2 text-amber-300">(DPAPI unavailable in this session — saving is disabled)</span>
        )}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="Paste your Gemini API key"
          className="min-w-[260px] flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:border-sky-500"
        />
        <button
          onClick={save}
          disabled={busy || !key.trim() || !status?.encryptionAvailable}
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save key"}
        </button>
        <button
          onClick={clear}
          disabled={busy || !status?.hasKey}
          className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:border-red-500 hover:text-red-300 disabled:opacity-50"
        >
          Remove key
        </button>
      </div>
      {msg && <p className="mt-2 text-sm text-emerald-300">{msg}</p>}
      {err && <p className="mt-2 text-sm text-red-400">{err}</p>}
    </div>
  );
}

import SettingsForm from "./settings-form";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-bold">⚙ Settings</h1>
      <p className="mt-1 text-sm text-slate-400">Connect your Gemini API key and choose the voice model.</p>
      <SettingsForm />
    </div>
  );
}

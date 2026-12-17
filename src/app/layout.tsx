import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gemini-Only Story Engine — AI Story Voice Production Studio",
  description:
    "Turn scripts into multi-voice audio stories with Gemini TTS: character-wise master reels, per-turn performance metadata, audio alignment, chronological assembly, selective regeneration.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">
        <header className="border-b border-slate-800 bg-slate-900/80">
          <nav className="mx-auto flex max-w-7xl items-center gap-6 px-6 py-4">
            <Link href="/" className="text-lg font-semibold text-white">
              🎙️ Gemini-Only Story Engine
            </Link>
            <Link href="/" className="text-sm text-slate-300 hover:text-white">
              Projects
            </Link>
            <Link href="/characters" className="text-sm text-slate-300 hover:text-white">
              Global voice library
            </Link>
            <span className="ml-auto text-xs text-slate-500">
              Generate by character · Segment by dialogue · Assemble by story order
            </span>
          </nav>
        </header>
        <main className="mx-auto max-w-7xl px-6 py-8">{children}</main>
      </body>
    </html>
  );
}

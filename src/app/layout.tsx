import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gemini-Only Story Engine",
  description:
    "Turn scripts into multi-voice audio stories with Gemini TTS: script parser, smart grouping, sequential queue and voice library.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased">
        <header className="border-b border-slate-800 bg-slate-900/80">
          <nav className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-4">
            <Link href="/" className="text-lg font-semibold text-white">
              🎙️ Gemini-Only Story Engine
            </Link>
            <Link href="/" className="text-sm text-slate-300 hover:text-white">
              Stories
            </Link>
            <Link href="/characters" className="text-sm text-slate-300 hover:text-white">
              Voice library
            </Link>
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
      </body>
    </html>
  );
}

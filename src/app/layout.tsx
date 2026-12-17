import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gemini-Only Story Engine",
  description:
    "Turn scripts into multi-voice audio stories with Gemini TTS: script parser, smart grouping, sequential queue and voice library.",
};

const nav = [
  { href: "/", label: "Stories" },
  { href: "/characters", label: "Voices" },
  { href: "/settings", label: "Settings" },
  { href: "/help", label: "Help · সহায়িকা" },
];

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen text-slate-100 antialiased">
        <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/80 backdrop-blur">
          <nav className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3.5">
            <Link href="/" className="flex items-center gap-2 text-lg font-bold text-white">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500 text-base">🎙</span>
              Gemini Story Engine
            </Link>
            <div className="flex flex-wrap gap-1 text-sm">
              {nav.map((n) => (
                <Link key={n.href} href={n.href} className="rounded-md px-3 py-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white">
                  {n.label}
                </Link>
              ))}
            </div>
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
        <footer className="mx-auto max-w-6xl px-6 pb-10 text-xs text-slate-500">
          Runs on your own computer. Your script and audio stay on this machine; only the text to be voiced is sent to Google Gemini.
        </footer>
      </body>
    </html>
  );
}

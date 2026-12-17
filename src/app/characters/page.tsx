import { asc } from "drizzle-orm";
import { db } from "@/db";
import { characters } from "@/db/schema";
import CharacterManager from "./character-manager";

export const dynamic = "force-dynamic";

export default async function CharactersPage() {
  const rows = await db.select().from(characters).orderBy(asc(characters.name));
  return (
    <div>
      <h1 className="text-2xl font-bold">🎭 Character &amp; voice library</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-400">
        Give every character a Gemini voice and an optional delivery style (for example “warmly and slowly”). New speakers found in scripts are added
        automatically. Press ▶ to hear a voice. Changing a voice only re-generates that character&apos;s parts.
      </p>
      <CharacterManager initial={rows.map((r) => ({ id: r.id, name: r.name, voice: r.voice, style: r.style ?? "" }))} />
    </div>
  );
}

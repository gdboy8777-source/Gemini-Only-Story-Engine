import { asc } from "drizzle-orm";
import { db } from "@/db";
import { characters } from "@/db/schema";
import CharacterManager from "./character-manager";

export const dynamic = "force-dynamic";

export default async function CharactersPage() {
  const rows = await db.select().from(characters).orderBy(asc(characters.name));
  return (
    <div>
      <h1 className="text-2xl font-semibold">Character &amp; voice library</h1>
      <p className="mt-1 text-sm text-slate-400">
        Assign a Gemini voice and an optional delivery style (e.g. “warmly and slowly”) to each
        character. New speakers found in scripts are added automatically.
      </p>
      <CharacterManager initial={rows} />
    </div>
  );
}

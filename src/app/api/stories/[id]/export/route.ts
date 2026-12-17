import { getStoryState, getSettings } from "@/lib/story-service";
import { createTar, type TarEntry } from "@/lib/tarball";
import { readProjectFile, projectDir } from "@/lib/storage";
import { readdir } from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

async function walk(dir: string, root: string, out: string[] = []): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, root, out);
    else out.push(path.relative(root, full));
  }
  return out;
}

/**
 * Project export: a tar archive with the complete manifest (script, dialogue
 * metadata, voice profiles, reel/clip records, settings) plus every audio
 * asset. API keys and secrets are NEVER included. Restore via POST /api/stories
 * (the manifest re-creates the project; extract audio into .data/projects/<id>/
 * or re-import metadata only).
 */
export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const state = await getStoryState(id);
  if (!state) return Response.json({ error: "Not found" }, { status: 404 });
  const settings = await getSettings();

  const manifest = {
    format: "gemini-only-story-engine/project-manifest",
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    title: state.story.title,
    script: state.story.script,
    dialogues: state.dialogues.map((d) => ({
      dialogueId: d.dialogueId,
      sequenceIndex: d.sequenceIndex,
      speaker: d.speakerName,
      text: d.text,
      ttsText: d.ttsText,
      emotion: d.emotion,
      delivery: d.delivery,
      intensity: d.intensity,
      pace: d.pace,
      pitchDirection: d.pitchDirection,
      pauseBeforeMs: d.pauseBeforeMs,
      pauseAfterMs: d.pauseAfterMs,
      needsReview: d.needsReview,
    })),
    characters: state.characters.map((c) => ({
      characterId: c.characterId,
      name: c.name,
      voiceProvider: c.voiceProvider,
      voiceId: c.voiceId,
      modelId: c.modelId,
      language: c.language,
      description: c.description,
      defaultDelivery: c.defaultDelivery,
      locked: c.locked,
      approved: c.approved,
    })),
    reels: state.reels.map((r) => ({
      reelKey: r.reelKey,
      voiceSnapshot: r.voiceSnapshot,
      sections: r.sections.map((s) => ({
        sectionIndex: s.sectionIndex,
        label: s.label,
        dialogueIds: s.dialogueIds,
        status: s.status,
      })),
    })),
    clips: state.clips.map((c) => ({
      dialogueId: c.dialogueId,
      version: c.version,
      startMs: c.startMs,
      endMs: c.endMs,
      alignmentStatus: c.alignmentStatus,
      confidence: c.confidence,
      method: c.method,
      status: c.status,
      reviewFlag: c.reviewFlag,
    })),
    settings,
    note: "No API keys or secrets are included in exports.",
  };

  const entries: TarEntry[] = [
    { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2)) },
  ];
  const root = projectDir(id);
  const files = await walk(root, root);
  for (const rel of files) {
    try {
      const data = await readProjectFile(id, rel);
      entries.push({ name: `project/${rel.replace(/\\/g, "/")}`, data });
    } catch {
      /* skip unreadable */
    }
  }
  // Original script snapshot
  entries.push({ name: "script/original_script.txt", data: Buffer.from(state.story.script) });

  const tar = createTar(entries);
  const filename = (state.story.title.replace(/[^\w.-]+/g, "_") || "project") + ".tar";
  return new Response(new Uint8Array(tar), {
    headers: {
      "Content-Type": "application/x-tar",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

/**
 * Project audio storage.
 *
 * Layout (docs/ARCHITECTURE.md):
 *   .data/projects/<storyId>/
 *     script/         original + parsed snapshots
 *     audio/
 *       master_reels/ narrator_master_v001.wav …
 *       sections/     <character>/<reelId>_s01_v001.wav …
 *       clips/        <character>/<dialogueId>_v001.wav …
 *       final/        final_story_v001.wav
 *     exports/
 *     backups/
 *
 * Safety rules:
 *   - atomic writes (tmp file + rename) — interrupted writes never corrupt a
 *     previously valid asset;
 *   - every path is traversal-guarded (must resolve inside the project dir);
 *   - files are addressed by stable relative paths recorded in the DB, and
 *     versioned names mean a new generation NEVER overwrites an old asset.
 *   - legacy v0.1 flat storage (.data/audio/segment-N.wav) remains readable.
 */

import { mkdir, readFile, rename, rm, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { sha256 } from "./jobs.ts";

export const STORAGE_ROOT = path.resolve(process.env.STORY_STORAGE_DIR || path.join(process.cwd(), ".data"));

const LEGACY_AUDIO_DIR = path.join(STORAGE_ROOT, "audio");

function safeJoin(root: string, rel: string): string {
  const target = path.resolve(root, rel);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (target !== root && !target.startsWith(rootWithSep)) {
    throw new Error(`Unsafe file path rejected: ${rel}`);
  }
  return target;
}

export function projectDir(storyId: number): string {
  return safeJoin(STORAGE_ROOT, path.join("projects", String(storyId)));
}

export type SavedFile = { file: string; hash: string; bytes: number };

/** Atomically write a project-relative file (e.g. audio/clips/rahim/D005_v001.wav). */
export async function saveProjectFile(storyId: number, relPath: string, data: Buffer): Promise<SavedFile> {
  const root = projectDir(storyId);
  const target = safeJoin(root, relPath);
  await mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${randomBytes(6).toString("hex")}`;
  await writeFile(tmp, data);
  await rename(tmp, target);
  return { file: relPath, hash: sha256(data), bytes: data.length };
}

export async function readProjectFile(storyId: number, relPath: string): Promise<Buffer> {
  return readFile(safeJoin(projectDir(storyId), relPath));
}

export async function projectFileExists(storyId: number, relPath: string): Promise<boolean> {
  try {
    await stat(safeJoin(projectDir(storyId), relPath));
    return true;
  } catch {
    return false;
  }
}

export async function deleteProjectFile(storyId: number, relPath: string): Promise<void> {
  await rm(safeJoin(projectDir(storyId), relPath), { force: true });
}

// ---------------------------------------------------------------------------
// Legacy v0.1 flat storage (kept so old stories keep working)
// ---------------------------------------------------------------------------

export async function saveAudio(name: string, data: Buffer): Promise<string> {
  await mkdir(LEGACY_AUDIO_DIR, { recursive: true });
  const target = safeJoin(LEGACY_AUDIO_DIR, path.basename(name));
  const tmp = `${target}.tmp-${randomBytes(6).toString("hex")}`;
  await writeFile(tmp, data);
  await rename(tmp, target);
  return name;
}

export async function readAudio(name: string): Promise<Buffer> {
  return readFile(safeJoin(LEGACY_AUDIO_DIR, path.basename(name)));
}

export async function deleteAudio(name: string): Promise<void> {
  await rm(safeJoin(LEGACY_AUDIO_DIR, path.basename(name)), { force: true });
}

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const AUDIO_DIR = path.join(process.cwd(), ".data", "audio");

export async function saveAudio(name: string, data: Buffer): Promise<string> {
  await mkdir(AUDIO_DIR, { recursive: true });
  await writeFile(path.join(AUDIO_DIR, path.basename(name)), data);
  return name;
}

export async function readAudio(name: string): Promise<Buffer> {
  return readFile(path.join(AUDIO_DIR, path.basename(name)));
}

export async function deleteAudio(name: string): Promise<void> {
  await rm(path.join(AUDIO_DIR, path.basename(name)), { force: true });
}

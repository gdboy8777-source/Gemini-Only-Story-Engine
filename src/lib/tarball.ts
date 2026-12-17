/**
 * Minimal pure-JS tar (ustar) writer/reader — used for project export/restore.
 * No dependencies; files up to 8 GB each (ustar size field limits apply).
 */

export type TarEntry = { name: string; data: Buffer; mode?: number; mtime?: number };

const BLOCK = 512;

function header(name: string, size: number, mode = 0o644, mtime = Math.floor(Date.now() / 1000)): Buffer {
  const buf = Buffer.alloc(BLOCK);
  const writeStr = (s: string, offset: number, len: number) => {
    buf.write(s.slice(0, len - 1), offset, len - 1, "utf8");
  };
  writeStr(name, 0, 100);
  writeStr(mode.toString(8).padStart(7, "0"), 100, 8);
  writeStr("0000000", 108, 8); // uid
  writeStr("0000000", 116, 8); // gid
  writeStr(size.toString(8).padStart(11, "0"), 124, 12);
  writeStr(mtime.toString(8).padStart(11, "0"), 136, 12);
  buf.write("        ", 148, 8, "ascii"); // checksum placeholder
  buf.write("0", 156, 1, "ascii"); // type: regular file
  writeStr("ustar", 257, 6);
  writeStr("00", 263, 2);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += buf[i];
  buf.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return buf;
}

export function createTar(entries: TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) {
    parts.push(header(e.name, e.data.length, e.mode, e.mtime));
    parts.push(e.data);
    const pad = (BLOCK - (e.data.length % BLOCK)) % BLOCK;
    if (pad > 0) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(BLOCK * 2)); // end-of-archive
  return Buffer.concat(parts);
}

export function extractTar(buf: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  while (offset + BLOCK <= buf.length) {
    const head = buf.subarray(offset, offset + BLOCK);
    const name = head.toString("utf8", 0, 100).replace(/\0.*$/, "");
    if (!name) break;
    const sizeOct = head.toString("ascii", 124, 136).replace(/\0.*$/, "").trim();
    const size = parseInt(sizeOct || "0", 8) || 0;
    const mode = parseInt(head.toString("ascii", 100, 108).replace(/\0.*$/, "").trim() || "644", 8) || 0o644;
    const mtime = parseInt(head.toString("ascii", 136, 148).replace(/\0.*$/, "").trim() || "0", 8) || 0;
    const type = head.toString("ascii", 156, 157);
    const dataStart = offset + BLOCK;
    const data = buf.subarray(dataStart, dataStart + size);
    if (type === "0" || type === "\0" || type === "") {
      entries.push({ name, data: Buffer.from(data), mode, mtime });
    }
    offset = dataStart + size + ((BLOCK - (size % BLOCK)) % BLOCK);
  }
  return entries;
}

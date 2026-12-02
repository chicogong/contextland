import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { directory, info, inside, portable, regular, within } from "./files.js";
import type { Source } from "./model.js";
import { checkStore, type Space } from "./workspace.js";

export const casKey = (digest: string) => `objects/sha256/${digest}`;
export function keyFor(source: Source) {
  const parts = portable(source.object_key);
  if (parts.some((p) => p.startsWith("."))) throw new Error("Hidden paths are reserved.");
  if (source.mode === "cas" && source.object_key !== casKey(source.sha256))
    throw new Error(`CAS key and SHA-256 differ: ${source.id}`);
  if (source.mode === "reference" && parts[0].toLowerCase() === "objects")
    throw new Error("Reference files need a path outside managed objects.");
  return source.object_key;
}
export async function hashFile(file: string) {
  const handle = await regular(file);
  const hash = createHash("sha256");
  let bytes = 0;
  try {
    for await (const data of handle.createReadStream({ autoClose: false })) {
      hash.update(data);
      bytes += data.length;
    }
  } finally {
    await handle.close();
  }
  return { sha256: hash.digest("hex"), bytes };
}
export interface StorageAdapter {
  verify(source: Source): Promise<void>;
  put(file: string, source: Source): Promise<void>;
  get(source: Source): Promise<import("node:stream").Readable>;
}
export class LocalStorageAdapter implements StorageAdapter {
  constructor(readonly root: string) {}
  async verify(source: Source) {
    const file = await inside(this.root, keyFor(source));
    if (!(await info(file))) throw new Error(`Missing original: ${source.id}`);
    const digest = await hashFile(file);
    if (digest.sha256 !== source.sha256 || digest.bytes !== source.bytes)
      throw new Error(`Original integrity mismatch: ${source.id}`);
  }
  async get(source: Source) {
    await this.verify(source);
    return (await regular(await inside(this.root, keyFor(source)))).createReadStream();
  }
  async put(file: string, source: Source) {
    const destination = await inside(this.root, keyFor(source));
    if (source.mode === "reference" || (await info(destination))) {
      await this.verify(source);
      return;
    }
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    const temp = join(dirname(destination), `.incoming-${randomUUID()}`);
    const original = await regular(file);
    try {
      const output = await open(temp, "wx", 0o600);
      try {
        await pipeline(original.createReadStream(), output.createWriteStream());
        const copied = await hashFile(temp);
        if (copied.sha256 !== source.sha256 || copied.bytes !== source.bytes)
          throw new Error("Original changed during import. Retry.");
        if (!(await info(destination))) await rename(temp, destination);
      } finally {
        await output.close();
        await rm(temp, { force: true });
      }
    } finally {
      await original.close();
    }
    await this.verify(source);
  }
}
export async function mounted(space: Space) {
  if (space.store === join(space.root, "storage"))
    await directory(await inside(space.root, "storage"));
  if (!(await info(space.store))?.isDirectory() || (await realpath(space.store)) !== space.store)
    throw new Error("Original-files directory is offline or moved.");
  return new LocalStorageAdapter(space.store);
}
export async function storeTarget(space: Space, selected: string) {
  const resolved = resolve(selected);
  const stat = await info(resolved);
  if (!stat?.isDirectory() || stat.isSymbolicLink())
    throw new Error("Select an existing local or synced folder.");
  const chosen = await realpath(resolved);
  checkStore(space.root, chosen);
  return chosen;
}
export function referenceKey(root: string, file: string) {
  if (!within(root, file))
    throw new Error("Reference mode requires a file already inside the original-files directory.");
  return relative(root, file).split(sep).join("/");
}
export function mediaType(file: string) {
  const suffix = basename(file).toLowerCase().split(".").pop() || "";
  const known: Record<string, string> = {
    pdf: "application/pdf",
    md: "text/markdown",
    txt: "text/plain",
    csv: "text/csv",
    json: "application/json",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    wav: "audio/wav",
    mp3: "audio/mpeg",
    mp4: "video/mp4",
  };
  return known[suffix] || "application/octet-stream";
}

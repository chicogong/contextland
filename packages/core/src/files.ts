import { isUtf8 } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readFile, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import lockfile from "proper-lockfile";

export const textLimit = 4 * 1024 * 1024;
export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
export const uid = (prefix: string) => `${prefix}_${randomUUID()}`;
export function hasCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}
export async function info(file: string) {
  try {
    return await lstat(file);
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
  }
}
export function portable(key: string) {
  const parts = key.split("/");
  if (
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        /[\\:<>"|?*\p{Cc}]/u.test(part) ||
        /[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part),
    )
  ) {
    throw new Error("Expected a portable relative path.");
  }
  return parts;
}
export function within(root: string, target: string) {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
// The caller chooses a root. Every existing component below that root must be physical.
export async function inside(root: string, key: string) {
  let current = root;
  for (const part of portable(key)) {
    const parent = await info(current);
    if (parent && (!parent.isDirectory() || parent.isSymbolicLink()))
      throw new Error(`Unsafe directory in ${key}`);
    current = join(current, part);
    if ((await info(current))?.isSymbolicLink()) throw new Error(`Symbolic link in ${key}`);
  }
  return current;
}
export async function directory(path: string) {
  const dir = resolve(path);
  if ((await info(dir))?.isSymbolicLink())
    throw new Error("Choose a directory directly, without a symbolic link.");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return realpath(dir);
}
export async function regular(file: string) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink())
    throw new Error(`Expected a regular file: ${basename(file)}`);
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  if (!(await handle.stat()).isFile()) {
    await handle.close();
    throw new Error("Expected a regular file.");
  }
  return handle;
}
export async function readText(file: string) {
  const handle = await regular(file);
  try {
    if ((await handle.stat()).size > textLimit) throw new Error("Knowledge text exceeds 4 MiB.");
    return knowledgeText(await handle.readFile());
  } finally {
    await handle.close();
  }
}
export function knowledgeText(bytes: Buffer) {
  if (bytes.length > textLimit) throw new Error("Knowledge text exceeds 4 MiB.");
  if (bytes.includes(0) || !isUtf8(bytes)) throw new Error("Expected UTF-8 knowledge text.");
  return bytes.toString("utf8");
}
export async function atomic(file: string, data: string, replace = false) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = join(dirname(file), `.contextland-${randomUUID()}.tmp`);
  const handle = await open(tmp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (replace) await rename(tmp, file);
    else await link(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}
export async function locked<T>(root: string, action: () => Promise<T>) {
  const state = await inside(root, ".contextland");
  await directory(state);
  const lock = await inside(root, ".contextland/write.lock");
  let release: () => Promise<void>;
  try {
    release = await lockfile.lock(state, {
      lockfilePath: lock,
      stale: 30000,
      retries: { retries: 8, minTimeout: 40, maxTimeout: 180 },
    });
  } catch (error) {
    if (hasCode(error, "ELOCKED"))
      throw new Error("Workspace busy. Retry after the current write finishes.");
    throw error;
  }
  try {
    return await action();
  } finally {
    await release();
  }
}
export function secretCheck(value: string) {
  if (
    /-----BEGIN (?:[A-Z0-9 ]* )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{35,}|npm_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|sk-(?:proj-)?[A-Za-z0-9_-]{24,})\b|(?:^|\n)\s*(?:[A-Za-z0-9_]*(?:API_KEY|ACCESS_TOKEN|SECRET_KEY|PASSWORD)|_authToken)\s*[:=]\s*["']?[^\s"']{8,}/im.test(
      value,
    )
  ) {
    throw new Error("Possible credential in versioned text. Remove it before proceeding.");
  }
}
export async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readText(file));
}
export function json(data: unknown) {
  return `${JSON.stringify(data, null, 2)}\n`;
}
export async function sameBytes(left: string, right: string) {
  return (await readFile(left)).equals(await readFile(right));
}

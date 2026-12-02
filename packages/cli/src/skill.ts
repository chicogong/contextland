import { cp, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { directory, info, inside, sameBytes } from "../../core/src/files.js";

async function equal(source: string, target: string): Promise<boolean> {
  const files = await readdir(source, { withFileTypes: true });
  if ((await readdir(target)).length !== files.length) return false;
  for (const entry of files) {
    const from = join(source, entry.name);
    const to = await inside(target, entry.name);
    const stat = await info(to);
    if (!stat) return false;
    if (entry.isDirectory()) {
      if (!stat.isDirectory() || !(await equal(from, to))) return false;
    } else if (!stat.isFile() || !(await sameBytes(from, to))) return false;
  }
  return true;
}
export async function installSkill(assets: string, agent: string, dest?: string) {
  if (!["codex", "claude"].includes(agent)) throw new Error("Choose codex or claude.");
  const base = resolve(
    dest ||
      (agent === "codex"
        ? join(homedir(), ".agents", "skills")
        : join(homedir(), ".claude", "skills")),
  );
  const root = await directory(base);
  const target = await inside(root, "contextland");
  const source = join(assets, "skills", "contextland");
  if (await info(target)) {
    if ((await info(target))?.isDirectory() && (await equal(source, target)))
      return { agent, path: target, installed: false, identical: true };
    throw new Error("A different skill already exists at the destination.");
  }
  const temp = await mkdtemp(join(dirname(target), `.${basename(target)}-`));
  try {
    await cp(source, temp, { recursive: true });
    await rename(temp, target);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  return { agent, path: target, installed: true };
}

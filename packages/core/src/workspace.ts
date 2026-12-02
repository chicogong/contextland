import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import {
  atomic,
  directory,
  info,
  inside,
  json,
  locked,
  readJson,
  readText,
  sha256,
  uid,
  within,
} from "./files.js";
import { git, gitResult } from "./git-process.js";
import {
  parseAs,
  sensitivity,
  stringify,
  type Template,
  template,
  type Workspace,
  workspaceSchema,
  yaml,
} from "./model.js";

export interface Space {
  root: string;
  config: Workspace;
  store: string;
}
const preferences = z.strictObject({ storage: z.string().min(1) });
const registration = z.strictObject({ root: z.string(), id: z.string(), name: z.string() });
const ignores = "/.contextland/\n/storage/\n.env\n.env.*\n.npmrc\n.DS_Store\n";
const registry = () => resolve(process.env.CONTEXTLAND_HOME || join(homedir(), ".contextland"));
export async function register(space: Space) {
  const base = await directory(registry());
  const key = `workspaces/${sha256(space.root)}.json`;
  await atomic(
    await inside(base, key),
    json({ id: space.config.id, name: space.config.name, root: space.root }),
    true,
  );
}
export async function listWorkspaces() {
  const base = registry();
  const folder = await inside(base, "workspaces");
  if (!(await info(folder))) return [];
  const rows = [];
  for (const name of (await readdir(folder)).sort()) {
    if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
    const row = parseAs(
      registration,
      await readJson(await inside(base, `workspaces/${name}`)),
      "local registration",
    );
    rows.push({ ...row, available: Boolean(await info(join(row.root, "contextland.yaml"))) });
  }
  return rows;
}
export function checkStore(root: string, store: string) {
  if (
    (within(root, store) && store !== join(root, "storage")) ||
    within(store, root) ||
    store.split(/[\\/]/).some((p) => [".git", ".contextland"].includes(p.toLowerCase()))
  ) {
    throw new Error("Use workspace/storage or a separate original-files directory.");
  }
}
async function checkLocalState(root: string) {
  if (
    (await info(join(root, ".git"))) &&
    git(root, ["ls-files", "-z", "--", ".contextland", "storage"])
  ) {
    throw new Error("Machine-local settings and original storage must be outside the Git index.");
  }
}
export async function openSpace(target?: string): Promise<Space> {
  const explicit = target || process.env.CONTEXTLAND_WORKSPACE;
  let root = await realpath(resolve(explicit || "."));
  while (!(await info(join(root, "contextland.yaml")))) {
    if (explicit || root === dirname(root) || (await info(join(root, ".git"))))
      throw new Error("Workspace not found. Run init or specify --workspace.");
    root = dirname(root);
  }
  await checkLocalState(root);
  const config = parseAs(
    workspaceSchema,
    yaml(await readText(await inside(root, "contextland.yaml"))),
    "contextland.yaml",
  );
  const local = await inside(root, ".contextland/local.json");
  let store = join(root, "storage");
  if (await info(local)) {
    const prefs = parseAs(preferences, await readJson(local), "local storage mapping");
    if (resolve(prefs.storage) !== prefs.storage)
      throw new Error("Storage mapping must be absolute.");
    store = prefs.storage;
  }
  checkStore(root, store);
  if (await info(store)) {
    if ((await realpath(store)) !== store || !(await info(store))?.isDirectory())
      throw new Error("Unsafe storage mapping.");
  }
  return { root, config, store };
}
export async function initSpace(target: string, kind: Template, assets: string, name?: string) {
  template.parse(kind);
  if (
    resolve(target)
      .split(/[\\/]/)
      .some((p) => [".git", ".contextland"].includes(p.toLowerCase()))
  )
    throw new Error("Choose a knowledge directory outside internal state.");
  const root = await directory(target);
  await checkLocalState(root);
  const top = gitResult(root, ["rev-parse", "--show-toplevel"]);
  if (top.ok && (await realpath(top.out.trim())) !== root)
    throw new Error("Select the Git repository root or a separate folder.");
  if (await info(join(root, "package.json"))) {
    const manifest = await readJson(await inside(root, "package.json"));
    if (
      typeof manifest === "object" &&
      manifest &&
      "name" in manifest &&
      ["contextland-workspace", "contextland"].includes(String(manifest.name))
    )
      throw new Error("Choose a knowledge folder outside the ContextLand software repository.");
  }
  const result = await locked(root, async () => {
    const marker = await inside(root, "contextland.yaml");
    if (await info(marker)) {
      const existing = await openSpace(root);
      if (!top.ok) git(root, ["init", "-b", "main"]);
      return { space: existing, created: false };
    }
    const preset = parseAs(
      z.object({ name: z.string(), sensitivity }),
      await readJson(join(assets, "templates", `${kind}.json`)),
      "template",
    );
    const config = parseAs(
      workspaceSchema,
      {
        schema_version: 1,
        id: uid("ws"),
        name: name || preset.name,
        template: kind,
        default_sensitivity: preset.sensitivity,
        storage: "default",
      },
      "workspace",
    );
    const ignore = await inside(root, ".gitignore");
    const previous = (await info(ignore)) ? await readText(ignore) : "";
    for (const folder of ["records", "sources", "entities", "storage"]) {
      const path = await inside(root, folder);
      if ((await info(path)) && !(await info(path))?.isDirectory())
        throw new Error(`Expected directory: ${basename(path)}`);
    }
    if (!top.ok) git(root, ["init", "-b", "main"]);
    for (const folder of ["records", "sources", "entities", "storage"])
      await directory(await inside(root, folder));
    const missing = ignores
      .trim()
      .split("\n")
      .filter((rule) => !previous.split(/\r?\n/).includes(rule));
    if (missing.length)
      await atomic(
        ignore,
        `${previous + (previous && !previous.endsWith("\n") ? "\n" : "") + missing.join("\n")}\n`,
        Boolean(await info(ignore)),
      );
    await atomic(marker, stringify(config));
    return { space: await openSpace(root), created: true };
  });
  await register(result.space);
  return { root, workspace: result.space.config, created: result.created };
}

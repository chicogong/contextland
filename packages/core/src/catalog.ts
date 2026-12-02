import { readdir, realpath } from "node:fs/promises";
import { basename, join } from "node:path";
import { info, inside, portable, readText, secretCheck, sha256 } from "./files.js";
import {
  type Entity,
  entitySchema,
  markdown,
  parseAs,
  type RecordMeta,
  recordSchema,
  type Source,
  sourceSchema,
  yaml,
} from "./model.js";
import { keyFor, LocalStorageAdapter, mounted } from "./storage.js";
import type { Space } from "./workspace.js";

export type Entry =
  | { kind: "record"; id: string; path: string; revision: string; meta: RecordMeta; body: string }
  | { kind: "source"; id: string; path: string; revision: string; meta: Source }
  | { kind: "entity"; id: string; path: string; revision: string; meta: Entity }
  | { kind: "markdown"; id: string; path: string; revision: string; title: string; body: string };
export function kindOf(path: string) {
  if (path === "contextland.yaml" || path === ".gitignore") return "control";
  const kind = /\.(md|markdown)$/i.test(path)
    ? "markdown"
    : /^sources\/.+\.ya?ml$/.test(path)
      ? "source"
      : /^entities\/.+\.ya?ml$/.test(path)
        ? "entity"
        : undefined;
  if (!kind) return undefined;
  const parts = portable(path);
  if (parts.some((p) => p.startsWith(".") || ["node_modules", "storage"].includes(p.toLowerCase())))
    return undefined;
  return kind;
}
export function parseEntry(path: string, text: string): Entry | undefined {
  const revision = sha256(text);
  const kind = kindOf(path);
  if (kind === "source") {
    const meta = parseAs(sourceSchema, yaml(text), path);
    keyFor(meta);
    if (portable(meta.filename).length !== 1)
      throw new Error(`Expected a source filename in ${path}`);
    return { kind, path, id: meta.id, revision, meta };
  }
  if (kind === "entity") {
    const meta = parseAs(entitySchema, yaml(text), path);
    return { kind, path, id: meta.id, revision, meta };
  }
  if (kind === "markdown") {
    const parsed = markdown(text);
    if (
      parsed.meta &&
      typeof parsed.meta === "object" &&
      ("schema_version" in parsed.meta ||
        ("id" in parsed.meta && String(parsed.meta.id).startsWith("rec_")))
    ) {
      const meta = parseAs(recordSchema, parsed.meta, path);
      return { kind: "record", path, id: meta.id, revision, meta, body: parsed.body.trim() };
    }
    const frontTitle =
      parsed.meta && typeof parsed.meta === "object" && "title" in parsed.meta
        ? parsed.meta.title
        : undefined;
    const title =
      (typeof frontTitle === "string" && frontTitle.trim()) ||
      /^#\s+(.+)$/m.exec(text)?.[1] ||
      basename(path);
    return { kind, path, id: `md:${path}`, revision, title, body: text.trim() };
  }
}
async function walk(root: string, prefix = ""): Promise<string[]> {
  const files: string[] = [];
  const dir = prefix ? join(root, prefix) : root;
  if (prefix && (await realpath(dir)) !== dir)
    throw new Error(`Symbolic link in knowledge: ${prefix}`);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const name = entry.name;
    if (name.startsWith(".") || ["storage", "node_modules"].includes(name.toLowerCase())) continue;
    const key = prefix ? `${prefix}/${name}` : name;
    if (entry.isSymbolicLink()) {
      if (kindOf(key) || ["records", "sources", "entities"].includes(key))
        throw new Error(`Symbolic link in knowledge: ${key}`);
      continue;
    }
    if (entry.isDirectory()) {
      if (
        (await info(join(dir, name, ".git"))) ||
        (await info(join(dir, name, "contextland.yaml")))
      )
        continue;
      files.push(...(await walk(root, key)));
    } else if (entry.isFile()) {
      const kind = kindOf(key);
      if (kind && kind !== "control") files.push(key);
    }
  }
  return files.sort();
}
export async function catalog(space: Space) {
  const entries: Entry[] = [];
  for (const path of await walk(space.root)) {
    const entry = parseEntry(path, await readText(await inside(space.root, path)));
    if (entry) entries.push(entry);
  }
  indexEntries(entries);
  return entries;
}
export function indexEntries(entries: Entry[]) {
  const index = new Map<string, Entry>();
  for (const entry of entries) {
    if (index.has(entry.id)) throw new Error(`Duplicate knowledge ID: ${entry.id}`);
    index.set(entry.id, entry);
  }
  return index;
}
export function references(entries: Entry[]) {
  const ids = indexEntries(entries);
  const originals = new Map<string, Source>();
  for (const entry of entries) {
    if (entry.kind === "source") {
      const source = entry.meta;
      const prior = originals.get(source.object_key);
      if (prior && (prior.sha256 !== source.sha256 || prior.bytes !== source.bytes))
        throw new Error(
          "Conflicting originals at one storage path. Restore the earlier bytes and import the new version at a separate path.",
        );
      originals.set(source.object_key, source);
    }
    if (entry.kind !== "record") continue;
    for (const [kind, links] of [
      ["source", entry.meta.sources],
      ["entity", entry.meta.entities || []],
    ] as const) {
      for (const id of links)
        if (ids.get(id)?.kind !== kind) throw new Error(`Missing ${kind} ${id} for ${entry.id}`);
    }
  }
}
export async function integrity(entries: Entry[], store: string) {
  references(entries);
  const adapter = new LocalStorageAdapter(store);
  for (const entry of entries) if (entry.kind === "source") await adapter.verify(entry.meta);
}
export async function validate(space: Space) {
  await mounted(space);
  const entries = await catalog(space);
  await integrity(entries, space.store);
  secretCheck(await readText(await inside(space.root, "contextland.yaml")));
  const ignore = await inside(space.root, ".gitignore");
  if (await info(ignore)) secretCheck(await readText(ignore));
  for (const entry of entries) secretCheck(await readText(await inside(space.root, entry.path)));
  return {
    valid: true,
    workspace: space.config.id,
    records: entries.filter((x) => x.kind === "record").length,
    sources: entries.filter((x) => x.kind === "source").length,
    entities: entries.filter((x) => x.kind === "entity").length,
    markdown: entries.filter((x) => x.kind === "markdown").length,
  };
}
export async function get(space: Space, id: string) {
  const item = (await catalog(space)).find((entry) => entry.id === id);
  if (!item) throw new Error("Knowledge ID not found.");
  return item;
}
export async function search(space: Space, query: string, limit = 20) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new Error("Search limit must be 1–100.");
  const term = query.trim().normalize("NFC").toLowerCase();
  if (!term) throw new Error("Enter a search term.");
  const entries = await catalog(space);
  const index = indexEntries(entries);
  return entries
    .flatMap((entry) => {
      const title =
        entry.kind === "record"
          ? entry.meta.title
          : entry.kind === "entity"
            ? entry.meta.name
            : entry.kind === "source"
              ? entry.meta.filename
              : entry.title;
      const body = "body" in entry ? entry.body : "";
      const metadata = "meta" in entry ? Object.values(entry.meta).flat().join(" ") : "";
      const text = [title, body, metadata].join("\n").normalize("NFC");
      const at = text.toLowerCase().indexOf(term);
      if (at < 0) return [];
      const sourceIDs =
        entry.kind === "record" ? entry.meta.sources : entry.kind === "source" ? [entry.id] : [];
      const sources = sourceIDs
        .map((id) => index.get(id))
        .filter((e) => e?.kind === "source")
        .map((e) => ({ id: e.id, object_key: e.meta.object_key, sha256: e.meta.sha256 }));
      return [
        {
          id: entry.id,
          kind: entry.kind,
          title,
          path: entry.path,
          workspace: space.config.id,
          snippet: text
            .slice(Math.max(0, at - 35), at + term.length + 80)
            .replace(/\s+/g, " ")
            .trim(),
          updated_at:
            entry.kind === "record"
              ? entry.meta.updated_at
              : entry.kind === "source"
                ? entry.meta.created_at
                : null,
          sources,
          rank: title.normalize("NFC").toLowerCase().includes(term) ? 0 : 1,
        },
      ];
    })
    .sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map(({ rank: _, ...row }) => row);
}

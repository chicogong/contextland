import { readdir, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { catalog, type Entry, integrity, parseEntry, references } from "./catalog.js";
import { atomic, info, inside, json, locked, secretCheck, sha256, uid } from "./files.js";
import { git, gitBlob } from "./git-process.js";
import {
  entitySchema,
  parseAs,
  type RecordMeta,
  renderRecord,
  type Sensitivity,
  type Source,
  sourceSchema,
  stringify,
  today,
} from "./model.js";
import {
  casKey,
  hashFile,
  keyFor,
  LocalStorageAdapter,
  mediaType,
  mounted,
  referenceKey,
  storeTarget,
} from "./storage.js";
import { openSpace, type Space } from "./workspace.js";

export interface RecordInput {
  title: string;
  body?: string;
  type?: string;
  tags?: string[];
  sources?: string[];
  entities?: string[];
  sensitivity?: Sensitivity;
}
function makeRecord(space: Space, id: string, input: RecordInput): RecordMeta {
  return {
    schema_version: 1,
    id,
    title: input.title,
    type: input.type || "note",
    tags: input.tags || [],
    sources: input.sources || [],
    entities: input.entities || [],
    sensitivity: input.sensitivity || space.config.default_sensitivity,
    status: "active",
    created_at: today(),
    updated_at: today(),
  };
}
async function writeRecord(
  space: Space,
  entries: Entry[],
  meta: RecordMeta,
  body: string,
  path: string,
  replace = false,
) {
  const text = renderRecord(meta, body);
  secretCheck(text);
  if (Buffer.byteLength(text) > 4 * 1024 * 1024) throw new Error("Knowledge text exceeds 4 MiB.");
  const entry = parseEntry(path, text);
  if (entry?.kind !== "record") throw new Error("Expected record.");
  references([...entries.filter((e) => e.id !== meta.id), entry]);
  await atomic(await inside(space.root, path), text, replace);
  return entry;
}
export async function addRecord(space: Space, input: RecordInput) {
  return locked(space.root, async () => {
    const id = uid("rec");
    return writeRecord(
      space,
      await catalog(space),
      makeRecord(space, id, input),
      input.body || "",
      `records/${id}.md`,
    );
  });
}
export async function updateRecord(
  space: Space,
  id: string,
  expected: string,
  input: Partial<RecordInput>,
) {
  return locked(space.root, async () => {
    const entries = await catalog(space);
    const item = entries.find((x) => x.id === id);
    if (item?.kind !== "record") throw new Error("Record not found.");
    if (item.revision !== expected)
      throw new Error("Record changed. Read the current revision and retry.");
    const { body, ...changes } = input;
    const fields = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
    return writeRecord(
      space,
      entries,
      { ...item.meta, ...fields, updated_at: today() },
      body ?? item.body,
      item.path,
      true,
    );
  });
}
export async function addEntity(space: Space, name: string, type: string, level?: Sensitivity) {
  return locked(space.root, async () => {
    const id = uid("ent");
    const meta = entitySchema.parse({
      schema_version: 1,
      id,
      name,
      type,
      sensitivity: level || space.config.default_sensitivity,
    });
    const text = stringify(meta);
    secretCheck(text);
    const path = `entities/${id}.yaml`;
    await atomic(await inside(space.root, path), text);
    return { id, path };
  });
}
export interface IngestOptions {
  mode: "cas" | "reference";
  dryRun?: boolean;
  title?: string;
  summary?: string;
  sensitivity?: Sensitivity;
}
export async function ingest(space: Space, filename: string, opts: IngestOptions) {
  const file = resolve(filename);
  const digest = await hashFile(file);
  const perform = async () => {
    space = await openSpace(space.root);
    const key =
      opts.mode === "reference"
        ? referenceKey(space.store, join(await realpath(dirname(file)), basename(file)))
        : casKey(digest.sha256);
    const suffix =
      opts.mode === "reference" ? sha256(`reference\n${key}\n${digest.sha256}`) : digest.sha256;
    const id = `src_${suffix}`;
    const meta = parseAs(
      sourceSchema,
      {
        schema_version: 1,
        id,
        type: "file",
        filename: basename(file),
        media_type: mediaType(file),
        storage: "default",
        mode: opts.mode,
        object_key: key,
        ...digest,
        created_at: today(),
        sensitivity: opts.sensitivity || space.config.default_sensitivity,
      },
      "source",
    );
    keyFor(meta);
    const entries = await catalog(space);
    const prior = entries.find((e) => e.id === id);
    if (
      prior &&
      (prior.kind !== "source" ||
        prior.meta.object_key !== key ||
        prior.meta.sha256 !== digest.sha256 ||
        prior.meta.bytes !== digest.bytes ||
        prior.meta.mode !== opts.mode)
    )
      throw new Error("Existing source ID has different content.");
    const source = prior?.kind === "source" ? prior.meta : meta;
    const recordId = `rec_${suffix}`;
    const oldRecord = entries.find((e) => e.id === recordId);
    if (oldRecord && (oldRecord.kind !== "record" || !oldRecord.meta.sources.includes(id)))
      throw new Error("Import record ID is already in use.");
    const sourcePath = prior?.path || `sources/${id}.yaml`;
    const recordPath = oldRecord?.path || `records/${recordId}.md`;
    const text = stringify(source);
    const draft = makeRecord(space, recordId, {
      title: opts.title || source.filename,
      type: "source-note",
      sources: [id],
      sensitivity: source.sensitivity,
    });
    secretCheck(text);
    const body = opts.summary || "";
    const draftText = oldRecord ? "" : renderRecord(draft, body);
    if (Buffer.byteLength(draftText) > 4 * 1024 * 1024)
      throw new Error("Knowledge text exceeds 4 MiB.");
    secretCheck(draftText);
    const newSource = parseEntry(sourcePath, text);
    const newRecord = oldRecord ? undefined : parseEntry(recordPath, draftText);
    references([
      ...entries,
      ...(!prior && newSource ? [newSource] : []),
      ...(!oldRecord && newRecord ? [newRecord] : []),
    ]);
    const adapter = await mounted(space, !opts.dryRun);
    const objectAction =
      source.mode === "reference"
        ? "verify-reference"
        : (await adapter.exists(source))
          ? "reuse"
          : prior
            ? "restore"
            : "store";
    if (opts.dryRun) {
      if (objectAction === "verify-reference" || objectAction === "reuse")
        await adapter.verify(source);
    } else {
      await adapter.put(file, source);
      if (!prior) await atomic(await inside(space.root, sourcePath), text);
      if (!oldRecord)
        await writeRecord(
          space,
          newSource && !prior ? [...entries, newSource] : entries,
          draft,
          body,
          recordPath,
        );
    }
    return {
      dry_run: !!opts.dryRun,
      duplicate: !!prior && !!oldRecord,
      source: id,
      record: recordId,
      sha256: digest.sha256,
      object_key: key,
      object_action: objectAction,
      paths: [sourcePath, recordPath],
    };
  };
  return opts.dryRun ? perform() : locked(space.root, perform);
}
export async function setStorage(space: Space, folder: string) {
  return locked(space.root, async () => {
    const store = await storeTarget(space, folder);
    const entries = await catalog(space);
    await integrity(entries, store);
    const current = new Set(
      entries.filter((e) => e.kind === "source").map((e) => e.meta.object_key),
    );
    const adapter = new LocalStorageAdapter(store);
    for (const [key, source] of await historicalCas(space)) {
      if (!current.has(key)) await adapter.verify(source);
    }
    await atomic(
      await inside(space.root, ".contextland/local.json"),
      json({ storage: store }),
      true,
    );
    return { storage: store, verified: true };
  });
}
async function historicalCas(space: Space) {
  if (git(space.root, ["rev-parse", "--is-shallow-repository"]).trim() === "true")
    throw new Error("Full Git history is required to inventory historical originals.");
  const historical = new Map<string, Source>();
  const rows = git(space.root, [
    "rev-list",
    "--full-history",
    "--objects",
    "--all",
    "--",
    "sources",
  ]).split("\n");
  for (const row of rows) {
    const pos = row.indexOf(" ");
    const path = row.slice(pos + 1);
    if (pos < 0 || !/^sources\/.+\.ya?ml$/.test(path)) continue;
    const entry = parseEntry(path, await gitBlob(space.root, row.slice(0, pos)));
    if (entry?.kind === "source" && entry.meta.mode === "cas")
      historical.set(entry.meta.object_key, entry.meta);
  }
  return historical;
}
export async function orphans(space: Space) {
  await mounted(space);
  const current = new Set(
    (await catalog(space))
      .filter((e) => e.kind === "source" && e.meta.mode === "cas")
      .map((e) => (e as Extract<Entry, { kind: "source" }>).meta.object_key),
  );
  const historical = await historicalCas(space);
  const folder = await inside(space.store, "objects/sha256");
  const names = (await info(folder)) ? (await readdir(folder)).sort() : [];
  const objects = names.filter((n) => /^[0-9a-f]{64}$/.test(n)).map(casKey);
  return {
    dry_run: true,
    unreferenced: objects.filter((key) => !current.has(key) && !historical.has(key)),
    retained_by_history: objects.filter((key) => !current.has(key) && historical.has(key)),
    temporary_files: names.filter((n) => /^\.incoming-[0-9a-f-]{36}$/.test(n)).map(casKey),
  };
}

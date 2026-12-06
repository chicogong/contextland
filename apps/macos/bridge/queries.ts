import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { z } from "zod";
import { normalize } from "./database.js";
import type { Metadata } from "./scanner.js";

export const scopeOptions = z.object({
  sid: z.string().optional(),
  sids: z.array(z.string()).optional(),
});
type Scope = z.infer<typeof scopeOptions>;
function scopeFilter(scope: Scope, column: string) {
  let ids = scope.sids;
  if (scope.sid !== undefined) {
    ids = ids && !ids.includes(scope.sid) ? [] : [scope.sid];
  }
  if (ids === undefined) return { sql: "", args: [] as string[] };
  if (ids.length === 1) return { sql: `${column}=?`, args: [ids[0]] };
  return { sql: `${column} IN (SELECT value FROM json_each(?))`, args: [JSON.stringify(ids)] };
}
export const searchOptions = scopeOptions.extend({
  recordType: z.string().optional(),
  query: z.string().max(1024).default(""),
  kind: z.string().optional(),
  tag: z.string().optional(),
  folder: z.string().optional(),
  order: z.enum(["title", "time"]).default("title"),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(200).default(80),
});
type Options = z.infer<typeof searchOptions>;
const visiblePath = "COALESCE(json_extract(d.meta,'$.drivePath'),d.rel)";
const columns =
  "d.id,d.sid," +
  visiblePath +
  " AS rel,d.title,d.kind,d.summary,d.modified,d.bytes,d.tags,d.warning";
function row(item: Record<string, unknown>) {
  return { ...item, tags: JSON.parse(String(item.tags)) as string[] };
}
export function list(db: DatabaseSync, o: Options) {
  const conditions: string[] = [];
  const params: SQLInputValue[] = [];
  const add = (sql: string, ...values: SQLInputValue[]) => {
    conditions.push(sql);
    params.push(...values);
  };
  const scope = scopeFilter(o, "d.sid");
  if (scope.sql) add(scope.sql, ...scope.args);
  if (o.recordType) add("d.kind='record' AND json_extract(d.meta,'$.recordType')=?", o.recordType);
  if (o.kind) add("d.kind=?", o.kind);
  if (o.tag) add("EXISTS(SELECT 1 FROM json_each(d.tags) WHERE value=?)", o.tag);
  if (o.folder) add(`substr(${visiblePath},1,length(?)+1)=?||'/'`, o.folder, o.folder);
  const term = normalize(o.query.trim());
  if ([...term].length >= 3)
    add(
      "d.id IN (SELECT rowid FROM search WHERE search MATCH ?)",
      `"${term.replaceAll('"', '""')}"`,
    );
  else if (term) add("instr(d.terms,?)>0", term);
  const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
  const total = Number(db.prepare(`SELECT count(*) AS n FROM docs d${where}`).get(...params)?.n);
  const order = o.order === "time" ? "d.modified DESC,d.id" : "d.title COLLATE NOCASE,d.rel,d.id";
  const fields = term
    ? columns.replace("d.summary", "substr(d.terms,max(1,instr(d.terms,?)-24),125) AS summary")
    : columns;
  const rows = db
    .prepare(`SELECT ${fields} FROM docs d${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...(term ? [term] : []), ...params, o.limit, o.offset)
    .map(row);
  return { rows, total };
}
export function facets(db: DatabaseSync, scope: Scope) {
  const { sql, args: params } = scopeFilter(scope, "d.sid");
  const where = sql ? ` WHERE ${sql}` : "";
  const matching = sql ? `${sql} AND ` : "";
  const tags = db
    .prepare(
      `SELECT DISTINCT value AS tag FROM docs d,json_each(d.tags) WHERE ${matching}d.tags!='[]' ORDER BY tag`,
    )
    .all(...params)
    .map((r) => String(r.tag));
  // SQLite has no reverse() function. Get directory components from source-relative paths.
  const folders = new Set<string>();
  for (const r of db
    .prepare(
      `SELECT ${visiblePath} AS rel FROM docs d WHERE ${matching}instr(${visiblePath},'/')>0`,
    )
    .iterate(...params)) {
    const parts = String(r.rel).split("/");
    parts.pop();
    let prefix = "";
    for (const p of parts) {
      prefix = prefix ? `${prefix}/${p}` : p;
      folders.add(prefix);
    }
  }
  return {
    tags,
    folders: [...folders].sort(),
    records: db
      .prepare(
        "SELECT json_extract(meta,'$.recordType') AS kind,count(*) AS count FROM docs d " +
          "WHERE d.kind='record' AND json_extract(meta,'$.recordType') IS NOT NULL" +
          (sql ? ` AND ${sql}` : "") +
          " GROUP BY 1 ORDER BY count DESC,kind",
      )
      .all(...params),
    kinds: db
      .prepare(
        "SELECT kind,count(*) AS count FROM docs d" +
          where +
          " GROUP BY kind ORDER BY count DESC,kind",
      )
      .all(...params),
  };
}
export function requireRow(db: DatabaseSync, id: number) {
  const doc = db.prepare("SELECT sid,rel,kind FROM docs WHERE id=?").get(id);
  if (!doc) throw new Error("资料已从索引移除，请重新选择。");
  return doc;
}
export function detail(db: DatabaseSync, id: number) {
  const doc = db
    .prepare(`SELECT ${columns},d.meta,d.body,d.intrinsic FROM docs d WHERE id=?`)
    .get(id);
  if (!doc) throw new Error("资料已从索引移除，请重新选择。");
  const meta = JSON.parse(String(doc.meta)) as Metadata;
  const lookup = db.prepare(
    "SELECT id,title FROM docs WHERE sid=? AND json_extract(meta,'$.key')=? ORDER BY id LIMIT 2",
  );
  const links = (meta.links || []).map((key) => {
    const hits = lookup.all(doc.sid, key);
    return {
      key,
      title: hits.length === 1 ? String(hits[0].title) : hits.length > 1 ? "ID 重复" : "引用未收录",
      id: hits.length === 1 ? Number(hits[0].id) : null,
    };
  });
  const referencedBy =
    (doc.kind === "manifest" || doc.kind === "entity") &&
    meta.key &&
    lookup.all(doc.sid, meta.key).length === 1
      ? db
          .prepare(
            "SELECT d.id,d.title,json_extract(d.meta,'$.key') AS key FROM docs d " +
              "WHERE d.sid=? AND d.kind='record' AND EXISTS " +
              "(SELECT 1 FROM json_each(d.meta,'$.links') WHERE value=?) ORDER BY d.title,d.id LIMIT 21",
          )
          .all(doc.sid, meta.key)
      : [];
  const { body, intrinsic, meta: _meta, ...compact } = doc;
  return {
    item: row(compact),
    body: String(body),
    intrinsic: JSON.parse(String(intrinsic)),
    meta,
    links,
    backlinks: referencedBy.slice(0, 20),
    moreBacklinks: referencedBy.length > 20,
  };
}
export function changes(db: DatabaseSync, scope: Scope) {
  const { sql, args } = scopeFilter(scope, "c.sid");
  const where = sql ? ` WHERE ${sql}` : "";
  return db
    .prepare(
      "SELECT c.id,c.sid,c.rel,c.action,c.time,d.id AS doc FROM changes c LEFT JOIN docs d ON d.sid=c.sid AND d.rel=COALESCE(c.doc_key,c.rel)" +
        where +
        " ORDER BY c.time DESC,c.id DESC LIMIT 200",
    )
    .all(...args);
}

import { existsSync, renameSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { desktopFiles, placeholder } from "./desktop-files.js";
import { webLink } from "./drive-types.js";
import { fileFormat } from "./file-format.js";
import type { LibrarySource } from "./preferences.js";
import { type Content, inspect, rootIdentity, walk } from "./scanner.js";

const schema = `
CREATE TABLE IF NOT EXISTS docs(
 id INTEGER PRIMARY KEY AUTOINCREMENT, sid TEXT NOT NULL, rel TEXT NOT NULL, stamp TEXT NOT NULL,
 modified REAL NOT NULL, bytes INTEGER NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, summary TEXT NOT NULL,
 body TEXT NOT NULL, intrinsic TEXT NOT NULL, tags TEXT NOT NULL, meta TEXT NOT NULL, warning TEXT NOT NULL,
 terms TEXT NOT NULL, UNIQUE(sid,rel));
CREATE INDEX IF NOT EXISTS doc_title ON docs(title COLLATE NOCASE,rel,id);
CREATE INDEX IF NOT EXISTS source_title ON docs(sid,title COLLATE NOCASE,rel,id);
CREATE INDEX IF NOT EXISTS doc_key ON docs(sid,json_extract(meta,'$.key')) WHERE json_extract(meta,'$.key') IS NOT NULL;
CREATE INDEX IF NOT EXISTS doc_time ON docs(sid,modified DESC);
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(terms,content='docs',content_rowid='id',tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS doc_insert AFTER INSERT ON docs BEGIN
 INSERT INTO search(rowid,terms) VALUES(new.id,new.terms); END;
CREATE TRIGGER IF NOT EXISTS doc_delete AFTER DELETE ON docs BEGIN
 INSERT INTO search(search,rowid,terms) VALUES('delete',old.id,old.terms); END;
CREATE TRIGGER IF NOT EXISTS doc_update AFTER UPDATE OF terms ON docs BEGIN
 INSERT INTO search(search,rowid,terms) VALUES('delete',old.id,old.terms);
 INSERT INTO search(rowid,terms) VALUES(new.id,new.terms); END;
CREATE TABLE IF NOT EXISTS scans(sid TEXT PRIMARY KEY, last REAL, identity TEXT, error TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS changes(id INTEGER PRIMARY KEY, sid TEXT NOT NULL, rel TEXT NOT NULL, action TEXT NOT NULL, time REAL NOT NULL);
CREATE INDEX IF NOT EXISTS change_order ON changes(sid,id DESC);
`;
function connect(file: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;${schema}`);
    if (
      !db
        .prepare("PRAGMA table_info(changes)")
        .all()
        .some((c) => c.name === "doc_key")
    )
      db.exec("ALTER TABLE changes ADD COLUMN doc_key TEXT");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
export function openIndex(home: string) {
  const file = join(home, "index.sqlite");
  let db: DatabaseSync;
  try {
    db = connect(file);
  } catch (error) {
    const code = (error as { errcode?: number }).errcode;
    if (code !== 11 && code !== 26) throw error;
    const suffix = `.damaged-${Date.now()}`;
    for (const part of [file, `${file}-wal`, `${file}-shm`])
      if (existsSync(part)) renameSync(part, part + suffix);
    db = connect(file);
  }
  return { db, reader: new DatabaseSync(file, { readOnly: true }) };
}
export const normalize = (s: string) => s.normalize("NFC").toLowerCase();
export const combine = (own: string[], local: string[]) => [...new Set([...own, ...local])];
const flatten = (s: string) =>
  s
    .replace(/^[#>\s*-]+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
export function fields(content: Content, rel: string, local: string[]) {
  const { title, kind, body, intrinsic, meta, warning } = content;
  const tags = combine(intrinsic, local);
  const metaText = Object.values(meta).flat().join(" ");
  const terms = normalize([title, rel, body, ...tags, metaText].join("\n"));
  return [
    title,
    kind,
    flatten(body.slice(0, 800)).slice(0, 160),
    body,
    JSON.stringify(intrinsic),
    JSON.stringify(tags),
    JSON.stringify(meta),
    warning,
    terms,
  ];
}
export function retag(db: DatabaseSync, source: LibrarySource, id: number) {
  const row = db.prepare("SELECT * FROM docs WHERE id=? AND sid=?").get(id, source.id);
  if (!row) throw new Error("资料已移除。");
  const rel = String(row.rel);
  const content = {
    title: String(row.title),
    kind: String(row.kind),
    body: String(row.body),
    intrinsic: JSON.parse(String(row.intrinsic)),
    meta: JSON.parse(String(row.meta)),
    warning: String(row.warning),
  };
  const values = fields(content, content.meta.drivePath ?? rel, source.labels[rel] || []);
  db.prepare("UPDATE docs SET tags=?,terms=? WHERE id=?").run(values[5], values[8], id);
}
export function forget(db: DatabaseSync, sid: string) {
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const table of ["docs", "scans", "changes"])
      db.prepare(`DELETE FROM ${table} WHERE sid=?`).run(sid);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export async function scan(
  db: DatabaseSync,
  source: LibrarySource,
  pdfTool: string,
  touched?: Set<string> | null,
) {
  const sid = source.id;
  const previous = db.prepare("SELECT identity,error FROM scans WHERE sid=?").get(sid);
  const lookup = db.prepare("SELECT rel,stamp,kind FROM docs WHERE sid=? AND rel=?");
  const candidates =
    touched && previous && !previous.error
      ? [...touched].flatMap((path) => lookup.all(sid, path))
      : [];
  const targeted = touched && candidates.length > 0 && candidates.length === touched.size;
  const old = targeted
    ? candidates
    : db.prepare("SELECT rel,stamp,kind FROM docs WHERE sid=?").all(sid);
  const remaining = new Map(old.map((r) => [String(r.rel), r]));
  const write =
    db.prepare(`INSERT INTO docs(sid,rel,stamp,modified,bytes,title,kind,summary,body,intrinsic,tags,meta,warning,terms)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(sid,rel) DO UPDATE SET stamp=excluded.stamp,modified=excluded.modified,
    bytes=excluded.bytes,title=excluded.title,kind=excluded.kind,summary=excluded.summary,body=excluded.body,
    intrinsic=excluded.intrinsic,tags=excluded.tags,meta=excluded.meta,warning=excluded.warning,terms=excluded.terms`);
  const change = db.prepare("INSERT INTO changes(sid,rel,action,time) VALUES(?,?,?,?)");
  const remove = db.prepare("DELETE FROM docs WHERE sid=? AND rel=?");
  const time = Date.now() / 1000;
  const stats = { added: 0, modified: 0, removed: 0, reused: 0, error: "" };
  db.exec("BEGIN IMMEDIATE");
  try {
    const identity = await rootIdentity(source);
    const contents = dirname(dirname(pdfTool));
    const bundledDemo =
      basename(contents) === "Contents" && source.root === join(contents, "Resources", "Demo");
    if (previous?.identity && previous.identity !== identity && !bundledDemo)
      throw new Error("原路径已指向其他文件夹。请核对后作为新来源添加。");
    let paths: Iterable<string> | AsyncIterable<string> = targeted ? touched : walk(source);
    let facts: Awaited<ReturnType<typeof desktopFiles>> | undefined;
    if (source.provider === "drive-desktop") {
      const selected: string[] = [];
      for await (const rel of paths) selected.push(rel);
      paths = selected;
      facts = await desktopFiles(source.root, selected, pdfTool);
    }
    for await (const rel of paths) {
      const s = await lstat(join(source.root, rel), { bigint: true });
      if (!s.isFile()) continue;
      const fact = facts?.get(rel);
      const stamp =
        (fact ? `drive:${String(fact.onlineOnly)}:${fact.driveID || ""}:` : "") +
        [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":");
      const before = remaining.get(rel);
      remaining.delete(rel);
      const upgraded =
        (before?.kind === "drivefile" || before?.kind === "file") &&
        fileFormat({ name: rel }).kind !== "drivefile";
      if (stamp === before?.stamp && !upgraded) {
        stats.reused++;
        continue;
      }
      const bytes = Number(s.size);
      const content = fact?.onlineOnly
        ? placeholder(rel)
        : await inspect(source, rel, bytes, pdfTool);
      if (fact) {
        if (fact.onlineOnly && before && !upgraded) {
          const cached = db
            .prepare(
              "SELECT title,body,kind,intrinsic,meta FROM docs WHERE sid=? AND rel=? AND modified=? AND bytes=?",
            )
            .get(sid, rel, Number(s.mtimeMs) / 1000, bytes);
          const cachedMeta = cached ? JSON.parse(String(cached.meta)) : undefined;
          const [oldDevice, oldInode] = String(before.stamp).split(":").slice(-5, -3);
          const sameFile =
            fact.driveID && cachedMeta?.driveID
              ? fact.driveID === cachedMeta.driveID
              : oldDevice === String(s.dev) && oldInode === String(s.ino);
          if (cached && sameFile)
            Object.assign(content, {
              title: String(cached.title),
              body: String(cached.body),
              kind: String(cached.kind),
              intrinsic: JSON.parse(String(cached.intrinsic)),
              meta: cachedMeta,
            });
        }
        content.meta.onlineOnly = fact.onlineOnly;
        if (fact.driveID && !content.meta.driveID) {
          content.meta.driveID = fact.driveID;
          content.meta.webURL = webLink(fact.driveID);
        }
      }
      write.run(
        sid,
        rel,
        stamp,
        Number(s.mtimeMs) / 1000,
        bytes,
        ...fields(content, rel, source.labels[rel] || []),
      );
      if (stamp === before?.stamp) {
        stats.reused++;
        continue;
      }
      const action = before === undefined ? "added" : "modified";
      stats[action]++;
      change.run(sid, rel, action, time);
    }
    if ((await rootIdentity(source)) !== identity) throw new Error("扫描期间来源发生变化。");
    for (const rel of remaining.keys()) {
      remove.run(sid, rel);
      change.run(sid, rel, "removed", time);
      stats.removed++;
    }
    db.prepare(
      "INSERT INTO scans(sid,last,identity,error) VALUES(?,?,?,'') ON CONFLICT(sid) DO UPDATE SET last=excluded.last,identity=excluded.identity,error=''",
    ).run(sid, time, identity);
    db.prepare(
      "DELETE FROM changes WHERE sid=? AND id < (SELECT id FROM changes WHERE sid=? ORDER BY id DESC LIMIT 1 OFFSET 499)",
    ).run(sid, sid);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    const message = error instanceof Error ? error.message : String(error);
    const reason = message.includes("ENOENT")
      ? "来源离线，保留上次索引。"
      : message.includes("EACCES") || message.includes("EPERM")
        ? "无法读取目录，请检查访问权限。"
        : message;
    db.prepare(
      "INSERT INTO scans(sid,error) VALUES(?,?) ON CONFLICT(sid) DO UPDATE SET error=excluded.error",
    ).run(sid, reason);
    return { added: 0, modified: 0, removed: 0, reused: 0, error: reason };
  }
  return stats;
}

import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { knowledgeText, sha256 } from "../../../packages/core/src/files.js";
import { fields } from "./database.js";
import { type DriveAccess, inventory } from "./drive-client.js";
import { safeGoogleLink, versionOf, webLink } from "./drive-types.js";
import { fileFormat, previewLimitMiB, visualPreview } from "./file-format.js";
import type { LibrarySource } from "./preferences.js";
import { type Content, type Metadata, pdfText } from "./scanner.js";

export const previewDir = (home: string, sid: string) => join(home, "drive-previews", sha256(sid));
function cacheName(key: string, extension = "pdf") {
  if (!/^[a-z0-9]{1,5}$/.test(extension)) throw new Error("本机预览格式无效。");
  return `${sha256(key)}.${extension}`;
}
export const previewPath = (home: string, sid: string, key: string, extension?: string) =>
  join(previewDir(home, sid), cacheName(key, extension));
const updateFields = "title=?,kind=?,summary=?,body=?,intrinsic=?,tags=?,meta=?,warning=?,terms=?";
export async function scanCloud(
  db: DatabaseSync,
  source: LibrarySource,
  client: DriveAccess,
  home: string,
) {
  if (!source.cloud) throw new Error("缺少云端来源配置。");
  const sid = source.id,
    time = Date.now() / 1000;
  const stats = { added: 0, modified: 0, removed: 0, reused: 0, error: "" };
  try {
    const entries = await inventory(client, source.cloud, source.excludes);
    const old = new Map(
      db
        .prepare("SELECT rel,stamp,meta,title,kind FROM docs WHERE sid=?")
        .all(sid)
        .map((d) => [String(d.rel), d]),
    );
    const add = db.prepare(
      "INSERT INTO docs(sid,rel,stamp,modified,bytes,title,kind,summary,body,intrinsic,tags,meta,warning,terms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    );
    const update = db.prepare(
      `UPDATE docs SET stamp=?,modified=?,bytes=?,${updateFields} WHERE sid=? AND rel=?`,
    );
    const log = db.prepare("INSERT INTO changes(sid,rel,action,time,doc_key) VALUES(?,?,?,?,?)");
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const { file, path } of entries) {
        const prior = old.get(file.id);
        old.delete(file.id);
        const before: Metadata = prior ? JSON.parse(String(prior.meta)) : {};
        const stamp = versionOf(file);
        const parent = file.parents?.[0] ?? source.cloud.folder;
        const url = safeGoogleLink(file.webViewLink) ?? webLink(file.id, file.resourceKey);
        const { kind, extension } = fileFormat(file);
        const sameFormat =
          prior?.kind === kind &&
          before.mime === file.mimeType &&
          (!before.cacheFile || (before.cacheExtension ?? "pdf") === extension);
        const unchanged =
          prior?.stamp === stamp &&
          before.drivePath === path &&
          before.parent === parent &&
          before.webURL === url &&
          before.mime === file.mimeType;
        if (unchanged && sameFormat) {
          stats.reused++;
          continue;
        }
        const meta: Metadata = {
          driveID: file.id,
          drivePath: path,
          webURL: url,
          revision: stamp,
          parent,
          resourceKey: file.resourceKey,
          mime: file.mimeType,
          contentLoaded: false,
        };
        let body = "",
          warning = "";
        if (prior?.stamp === stamp && before.contentLoaded && sameFormat) {
          const cached = db
            .prepare("SELECT body,warning FROM docs WHERE sid=? AND rel=?")
            .get(sid, file.id);
          body = String(cached?.body ?? "");
          warning = String(cached?.warning ?? "");
          Object.assign(meta, {
            contentLoaded: true,
            contentHash: before.contentHash,
            cacheFile: before.cacheFile,
            cacheExtension: before.cacheExtension,
          });
        }
        const content: Content = { title: file.name, kind, body, warning, intrinsic: [], meta };
        const values = fields(content, path, source.labels[file.id] ?? []);
        const modified = Date.parse(file.modifiedTime ?? "") / 1000;
        const dates = [Number.isFinite(modified) ? modified : 0, Number(file.size) || 0];
        if (prior) {
          update.run(stamp, ...dates, ...values, sid, file.id);
          if (unchanged) {
            stats.reused++;
            continue;
          }
          stats.modified++;
        } else {
          add.run(sid, file.id, stamp, ...dates, ...values);
          stats.added++;
        }
        log.run(sid, path, prior ? "modified" : "added", time, file.id);
      }
      for (const [id, prior] of old) {
        db.prepare("DELETE FROM docs WHERE sid=? AND rel=?").run(sid, id);
        log.run(sid, JSON.parse(String(prior.meta)).drivePath ?? id, "removed", time, id);
        stats.removed++;
      }
      db.prepare(
        "INSERT INTO scans(sid,last,identity,error) VALUES(?,?,?,'') ON CONFLICT(sid) DO UPDATE SET last=excluded.last,identity=excluded.identity,error=''",
      ).run(sid, time, source.cloud.folder);
      db.prepare(
        "DELETE FROM changes WHERE sid=? AND id < (SELECT id FROM changes WHERE sid=? ORDER BY id DESC LIMIT 1 OFFSET 499)",
      ).run(sid, sid);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    const dir = previewDir(home, sid);
    const keep = new Set(
      db
        .prepare(
          "SELECT json_extract(meta,'$.cacheFile') AS key,json_extract(meta,'$.cacheExtension') AS ext FROM docs WHERE sid=? AND json_extract(meta,'$.cacheFile') IS NOT NULL",
        )
        .all(sid)
        .map((r) => cacheName(String(r.key), String(r.ext ?? "pdf"))),
    );
    for (const f of await readdir(dir).catch(() => []))
      if (/^[a-f0-9]{64}\.[a-z0-9]+$/.test(f) && !keep.has(f))
        await rm(join(dir, f), { force: true }).catch(() => {});
    return stats;
  } catch (error) {
    const message = error instanceof Error ? error.message : "读取云端目录失败。";
    db.prepare(
      "INSERT INTO scans(sid,error) VALUES(?,?) ON CONFLICT(sid) DO UPDATE SET error=excluded.error",
    ).run(sid, message);
    return { added: 0, modified: 0, removed: 0, reused: 0, error: message };
  }
}
export async function cacheCloudFile(
  db: DatabaseSync,
  source: LibrarySource,
  id: number,
  client: DriveAccess,
  home: string,
  pdfTool: string,
) {
  if (!source.cloud) throw new Error("请选择云端资料。");
  const row = db.prepare("SELECT * FROM docs WHERE sid=? AND id=?").get(source.id, id);
  if (!row) throw new Error("资料已移除。");
  const meta: Metadata = JSON.parse(String(row.meta));
  const { account, folder } = source.cloud;
  const latest = async () => {
    const siblings = await client.children(account, [meta.parent ?? folder]);
    const f = siblings.find((f) => f.id === meta.driveID);
    if (!f || versionOf(f) !== row.stamp || f.name !== row.title || f.mimeType !== meta.mime)
      throw new Error("云端原件已变动，请刷新来源后重新读取。");
    return f;
  };
  const file = await latest(),
    fmt = fileFormat(file);
  if (!fmt.extension) throw new Error("此格式请在 Google Drive 中打开。");
  const limit = previewLimitMiB(fmt.kind) * 1024 * 1024;
  if (!file.mimeType.startsWith("application/vnd.google-apps.") && Number(file.size) > limit)
    throw new Error("原件超过本机预览上限，请打开云端原件。");
  const dir = previewDir(home, source.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(join(dir, "fetch-"));
  try {
    const local = join(tmp, `original.${fmt.extension}`);
    await client.fetch(account, file, local, fmt.extension === "md" ? "txt" : fmt.extension);
    if ((await stat(local)).size > limit) throw new Error("导出内容超过本机预览上限。");
    const data = await readFile(local);
    let body = "",
      warning = "";
    if (fmt.extension === "pdf") {
      const pdf = await pdfText(pdfTool, local);
      body = pdf.text;
      warning = pdf.warning;
    } else if (!visualPreview(fmt.kind)) {
      body = knowledgeText(data);
      if (fmt.kind === "gsheet")
        warning = "正文为首张工作表的 TSV 快照。全部工作表可在 Google Drive 中查看。";
    }
    await latest();
    meta.contentHash = sha256(data);
    meta.contentLoaded = true;
    if (fmt.extension === "pdf" || visualPreview(fmt.kind)) {
      meta.cacheFile = `${file.id}@${meta.contentHash}`;
      meta.cacheExtension = fmt.extension;
      await rename(local, previewPath(home, source.id, meta.cacheFile, fmt.extension));
    }
    const content: Content = {
      title: file.name,
      kind: fmt.kind,
      body,
      warning,
      intrinsic: [],
      meta,
    };
    db.prepare(`UPDATE docs SET ${updateFields} WHERE id=?`).run(
      ...fields(content, meta.drivePath ?? file.name, source.labels[file.id] ?? []),
      id,
    );
    return true;
  } finally {
    await rm(tmp, { force: true, recursive: true });
  }
}

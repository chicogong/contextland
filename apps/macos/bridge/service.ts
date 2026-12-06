import { type FSWatcher, watch } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { parseEntry } from "../../../packages/core/src/catalog.js";
import { info, inside, readText } from "../../../packages/core/src/files.js";
import { keyFor, mounted } from "../../../packages/core/src/storage.js";
import { openSpace } from "../../../packages/core/src/workspace.js";
import { noteArgs, renderNote } from "./context-note.js";
import { forget, openIndex, retag, scan } from "./database.js";
import { desktopFiles } from "./desktop-files.js";
import { type DriveAccess, DriveClient } from "./drive-client.js";
import { cacheCloudFile, previewDir, previewPath, scanCloud } from "./drive-index.js";
import { accountSchema, cloudSchema, desktopMounts, driveId } from "./drive-types.js";
import { visualPreview } from "./file-format.js";
import { areaSchema, cleanTags, Preferences } from "./preferences.js";
import {
  changes,
  detail,
  facets,
  list,
  requireRow,
  scopeOptions,
  searchOptions,
} from "./queries.js";
import { checkedPath, ignored } from "./scanner.js";

const sourceArg = z.object({ sid: z.string() });

const docArg = z.object({ id: z.number().int().positive() });
export class BrowserService {
  private tail: Promise<unknown> = Promise.resolve();
  private watchers = new Map<string, FSWatcher>();
  private timers = new Map<string, NodeJS.Timeout>();
  private touched = new Map<string, Set<string> | null>();
  private retry?: NodeJS.Timeout;
  private busy = new Set<string>();
  private scheduled = new Set<string>();
  private started = false;
  private cloudAttempt = new Map<string, number>();
  private closed = false;
  private facetVersion = -1;
  private facetCache = new Map<string, ReturnType<typeof facets>>();
  private index: ReturnType<typeof openIndex>;
  private constructor(
    private prefs: Preferences,
    private pdfTool: string,
    private notify: () => void,
    private drive: DriveAccess,
  ) {
    this.index = openIndex(prefs.home);
  }
  static async open(
    home: string,
    pdfTool: string,
    notify = () => {},
    drive: DriveAccess = new DriveClient(home, join(dirname(pdfTool), "rclone")),
  ) {
    const result = new BrowserService(await Preferences.open(home), pdfTool, notify, drive);
    result.reconcilePreferences();
    return result;
  }
  private reconcilePreferences() {
    const { db } = this.index;
    const registered = new Map(this.prefs.library.sources.map((s) => [s.id, s]));
    for (const r of db
      .prepare("SELECT sid FROM docs UNION SELECT sid FROM scans UNION SELECT sid FROM changes")
      .all()) {
      if (!registered.has(String(r.sid))) forget(db, String(r.sid));
    }
    const tagged = db.prepare(
      "SELECT id,rel,tags,intrinsic FROM docs WHERE sid=? AND tags!=intrinsic",
    );
    const get = db.prepare("SELECT id FROM docs WHERE sid=? AND rel=?");
    db.exec("BEGIN");
    try {
      for (const s of registered.values()) {
        const ids = new Set(tagged.all(s.id).map((r) => Number(r.id)));
        for (const rel of Object.keys(s.labels)) {
          const r = get.get(s.id, rel);
          if (r) ids.add(Number(r.id));
        }
        for (const id of ids) retag(db, s, id);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  private write<T>(action: () => Promise<T>): Promise<T> {
    const result = this.tail.then(action);
    this.tail = result.catch(() => {});
    return result;
  }
  private state() {
    const { reader } = this.index;
    const counts = new Map(
      reader
        .prepare("SELECT sid,count(*) AS n FROM docs GROUP BY sid")
        .all()
        .map((r) => [String(r.sid), Number(r.n)]),
    );
    const scans = new Map(
      reader
        .prepare("SELECT * FROM scans")
        .all()
        .map((r) => [String(r.sid), r]),
    );
    return this.prefs.library.sources.map((s) => {
      const scan = scans.get(s.id);
      return {
        id: s.id,
        name: s.name,
        kind: s.kind,
        area: s.area ?? "unassigned",
        provider: s.provider,
        root: s.root,
        auto: s.auto,
        excludes: s.excludes,
        count: counts.get(s.id) || 0,
        last: scan?.last ?? null,
        error: scan?.error || "",
        busy: this.busy.has(s.id),
      };
    });
  }
  private unwatch(id: string) {
    this.touched.delete(id);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.watchers.get(id)?.close();
    this.watchers.delete(id);
  }
  private schedule(id: string, ms = 500, file?: string) {
    if (this.closed) return;
    const paths = this.touched.get(id);
    if (!file || paths === null || (paths && paths.size >= 64)) this.touched.set(id, null);
    else this.touched.set(id, (paths || new Set<string>()).add(file));
    clearTimeout(this.timers.get(id));
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        if (this.scheduled.has(id)) {
          this.schedule(id, 800);
          return;
        }
        this.scheduled.add(id);
        this.write(async () => {
          const touched = this.touched.get(id);
          this.touched.delete(id);
          if (this.prefs.library.sources.some((s) => s.id === id && s.auto))
            await this.refresh(id, touched);
        })
          .catch(() => {})
          .finally(() => this.scheduled.delete(id));
      }, ms),
    );
  }
  private watchSource(id: string) {
    if (!this.started || this.closed || this.watchers.has(id)) return;
    const source = this.prefs.get(id);
    if (!source.auto || source.cloud) return;
    try {
      const watcher = watch(source.root, { recursive: true }, (event, rel) => {
        const current = this.prefs.library.sources.find((s) => s.id === id);
        if (!current?.auto) return;
        if (!rel || !ignored(String(rel), current))
          this.schedule(id, 500, event === "change" && rel ? String(rel) : undefined);
      });
      watcher.on("error", () => {
        this.unwatch(id);
        this.schedule(id);
      });
      this.watchers.set(id, watcher);
    } catch {
      /* A disconnected volume is retried on the next heartbeat. */
    }
  }
  private async refresh(id: string, touched?: Set<string> | null) {
    const s = this.prefs.get(id);
    this.watchSource(id);
    this.busy.add(id);
    this.notify();
    try {
      if (s.cloud) this.cloudAttempt.set(id, Date.now());
      const stats = s.cloud
        ? await scanCloud(this.index.db, s, this.drive, this.prefs.home)
        : await scan(this.index.db, s, this.pdfTool, touched);
      if (stats.error) this.unwatch(id);
      return stats;
    } finally {
      this.busy.delete(id);
      this.notify();
    }
  }
  async call(method: string, params: unknown = {}): Promise<unknown> {
    const db = this.index.reader;
    switch (method) {
      case "drive-mounts":
        return desktopMounts();
      case "drive-accounts":
        return this.drive.accounts();
      case "drive-login":
        return this.drive.signIn(
          z.object({ clientFile: z.string().optional() }).parse(params).clientFile,
        );
      case "drive-auth-url":
        return this.drive.loginURL ?? "";
      case "drive-cancel":
        this.drive.cancel();
        return true;
      case "drive-forget":
        return this.write(async () => {
          const account = accountSchema.parse(params);
          if (
            this.prefs.library.sources.some(
              (s) =>
                s.cloud?.account.name === account.name &&
                s.cloud?.account.managed === account.managed,
            )
          )
            throw new Error("先断开使用此账号的资料来源，再移除本机登录。");
          await this.drive.forget(account);
          return true;
        });
      case "drive-root":
        return this.drive.root(accountSchema.parse(params));
      case "drive-folders": {
        const { account, parent } = z
          .object({ account: accountSchema, parent: driveId })
          .parse(params);
        return (await this.drive.folders(account, parent))
          .map((f) => ({ id: f.id, name: f.name, resourceKey: f.resourceKey }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }
      case "drive-add":
        return this.write(async () => {
          const { cloud, name, area } = z
            .object({
              cloud: cloudSchema,
              name: z.string().min(1).max(120),
              area: areaSchema.optional(),
            })
            .parse(params);
          const before = this.prefs.library.sources;
          const s = await this.prefs.addCloud(cloud, name, area);
          const stats = await this.refresh(s.id);
          if (stats.error) {
            const prior = before.find((p) => p.id === s.id);
            if (prior !== s) await this.prefs.save(before);
            if (!prior) forget(this.index.db, s.id);
            this.notify();
            throw new Error(stats.error);
          }
          return s.id;
        });
      case "drive-read":
        return this.write(async () => {
          const { id } = docArg.parse(params);
          const s = this.prefs.get(String(requireRow(db, id).sid));
          const result = await cacheCloudFile(
            this.index.db,
            s,
            id,
            this.drive,
            this.prefs.home,
            this.pdfTool,
          );
          this.notify();
          return result;
        });
      case "context-note": {
        const args = noteArgs.parse(params);
        return renderNote(db, this.prefs.get(args.sourceID), args);
      }
      case "library":
        return this.state();
      case "start": {
        if (!this.started) {
          this.started = true;
          for (const s of this.prefs.library.sources)
            if (s.auto) {
              this.watchSource(s.id);
              this.schedule(s.id, 100);
            }
          this.retry = setInterval(() => {
            for (const s of this.prefs.library.sources)
              if (
                s.auto &&
                !this.watchers.has(s.id) &&
                (!s.cloud || Date.now() - (this.cloudAttempt.get(s.id) ?? 0) >= 300000) &&
                !this.busy.has(s.id)
              )
                this.schedule(s.id);
          }, 30000);
        }
        return true;
      }
      case "list":
        return list(db, searchOptions.parse(params));
      case "facets": {
        const scope = scopeOptions.parse(params);
        // Writes commit through a separate SQLite connection. Invalidate only after commit.
        const version = Number(db.prepare("PRAGMA data_version").get()?.data_version);
        if (version !== this.facetVersion) {
          this.facetCache.clear();
          this.facetVersion = version;
        }
        const key = JSON.stringify([scope.sid ?? null, scope.sids?.slice().sort() ?? null]);
        const cached = this.facetCache.get(key);
        if (cached) return cached;
        const result = facets(db, scope);
        if (this.facetCache.size >= 32) this.facetCache.clear();
        this.facetCache.set(key, result);
        return result;
      }
      case "changes":
        return changes(db, scopeOptions.parse(params));
      case "detail": {
        const { id } = docArg.parse(params);
        const result = detail(db, id);
        const r = requireRow(db, id);
        const s = this.prefs.get(String(r.sid));
        let file: string | null = null;
        if (s.cloud && result.meta.cacheFile) {
          const cached = previewPath(
            this.prefs.home,
            s.id,
            result.meta.cacheFile,
            result.meta.cacheExtension,
          );
          if ((await info(cached))?.isFile()) file = cached;
        } else if (
          !s.cloud &&
          !result.meta.onlineOnly &&
          (r.kind === "pdf" || visualPreview(String(r.kind)))
        ) {
          try {
            const rel = String(r.rel);
            const path = await checkedPath(s.root, rel);
            if (s.provider === "drive-desktop") {
              const facts = await desktopFiles(s.root, [rel], this.pdfTool);
              result.meta.onlineOnly = facts.get(rel)?.onlineOnly ?? true;
            }
            if (!result.meta.onlineOnly) file = path;
          } catch {
            /* The index remains usable while the original is offline. */
          }
        }
        return {
          ...result,
          stamp: String(db.prepare("SELECT stamp FROM docs WHERE id=?").get(id)?.stamp ?? ""),
          local: s.labels[String(r.rel)] || [],
          file,
        };
      }
      case "locate": {
        const { id, original } = docArg
          .extend({ original: z.boolean().default(false) })
          .parse(params);
        const r = requireRow(db, id);
        const s = this.prefs.get(String(r.sid));
        if (s.cloud) throw new Error("请通过云端链接打开此原件。");
        const file = await checkedPath(s.root, String(r.rel));
        if (!original) return file;
        const entry = parseEntry(String(r.rel), await readText(file));
        if (entry?.kind !== "source") throw new Error("此条资料没有原件清单。");
        const cached = db.prepare("SELECT meta FROM docs WHERE id=?").get(id);
        const shown = JSON.parse(String(cached?.meta));
        if (
          entry.id !== shown.key ||
          entry.meta.sha256 !== shown.digest ||
          entry.meta.object_key !== shown.objectKey
        ) {
          throw new Error("原件清单已被外部修改。请刷新来源后重新核对。");
        }
        const space = await openSpace(s.root);
        await (await mounted(space)).verify(entry.meta);
        return inside(space.store, keyFor(entry.meta));
      }
      case "add":
        return this.write(async () => {
          const { path, name, driveDesktop, area } = z
            .object({
              path: z.string(),
              name: z.string().optional(),
              driveDesktop: z.boolean().default(false),
              area: areaSchema.optional(),
            })
            .parse(params);
          const s = await this.prefs.add(path, name, driveDesktop, area);
          await this.refresh(s.id);
          return s.id;
        });
      case "refresh":
        return this.write(() => this.refresh(sourceArg.parse(params).sid));
      case "settings":
        return this.write(async () => {
          const { sid, ...patch } = sourceArg
            .extend({
              name: z.string(),
              auto: z.boolean(),
              excludes: z.array(z.string()),
              area: areaSchema.optional(),
            })
            .parse(params);
          await this.prefs.update(sid, patch);
          this.unwatch(sid);
          return this.refresh(sid);
        });
      case "tags":
        return this.write(async () => {
          const { id, tags } = docArg.extend({ tags: z.array(z.string()) }).parse(params);
          const r = requireRow(db, id);
          const s = this.prefs.get(String(r.sid));
          const labels = { ...s.labels };
          const names = cleanTags(tags);
          if (names.length) labels[String(r.rel)] = names;
          else delete labels[String(r.rel)];
          const next = await this.prefs.update(s.id, { labels });
          retag(this.index.db, next, id);
          this.notify();
          return true;
        });
      case "remove":
        return this.write(async () => {
          const { sid } = sourceArg.parse(params);
          this.prefs.get(sid);
          this.unwatch(sid);
          await this.prefs.save(this.prefs.library.sources.filter((s) => s.id !== sid));
          forget(this.index.db, sid);
          this.cloudAttempt.delete(sid);
          await rm(previewDir(this.prefs.home, sid), { force: true, recursive: true });
          this.notify();
          return true;
        });
      default:
        throw new Error("未知的浏览器操作。");
    }
  }
  stopLogin() {
    this.drive.cancel();
  }
  async close() {
    this.stopLogin();
    this.closed = true;
    clearInterval(this.retry);
    for (const id of new Set([...this.watchers.keys(), ...this.timers.keys()])) this.unwatch(id);
    await this.tail;
    this.index.reader.close();
    this.index.db.close();
  }
}

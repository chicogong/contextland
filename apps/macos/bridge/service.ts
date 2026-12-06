import { type FSWatcher, watch } from "node:fs";
import { z } from "zod";
import { parseEntry } from "../../../packages/core/src/catalog.js";
import { inside, readText } from "../../../packages/core/src/files.js";
import { keyFor, mounted } from "../../../packages/core/src/storage.js";
import { openSpace } from "../../../packages/core/src/workspace.js";
import { forget, openIndex, retag, scan } from "./database.js";
import { cleanTags, Preferences } from "./preferences.js";
import { changes, detail, facets, list, requireRow, searchOptions } from "./queries.js";
import { checkedPath, ignored } from "./scanner.js";

const sourceArg = z.object({ sid: z.string() });
const scope = z.object({ sid: z.string().optional() });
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
  private closed = false;
  private index: ReturnType<typeof openIndex>;
  private constructor(
    private prefs: Preferences,
    private pdfTool: string,
    private notify: () => void,
  ) {
    this.index = openIndex(prefs.home);
  }
  static async open(home: string, pdfTool: string, notify = () => {}) {
    const result = new BrowserService(await Preferences.open(home), pdfTool, notify);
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
    if (!source.auto) return;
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
      const stats = await scan(this.index.db, s, this.pdfTool, touched);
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
              if (s.auto && !this.watchers.has(s.id)) this.schedule(s.id);
          }, 30000);
        }
        return true;
      }
      case "list":
        return list(db, searchOptions.parse(params));
      case "facets":
        return facets(db, scope.parse(params).sid);
      case "changes":
        return changes(db, scope.parse(params).sid);
      case "detail": {
        const { id } = docArg.parse(params);
        const result = detail(db, id);
        const r = requireRow(db, id);
        const s = this.prefs.get(String(r.sid));
        let file: string | null = null;
        if (r.kind === "pdf") {
          try {
            file = await checkedPath(s.root, String(r.rel));
          } catch {
            /* Keep cached PDF text available offline. */
          }
        }
        return { ...result, local: s.labels[String(r.rel)] || [], file };
      }
      case "locate": {
        const { id, original } = docArg
          .extend({ original: z.boolean().default(false) })
          .parse(params);
        const r = requireRow(db, id);
        const s = this.prefs.get(String(r.sid));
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
          const { path, name } = z
            .object({ path: z.string(), name: z.string().optional() })
            .parse(params);
          const s = await this.prefs.add(path, name);
          await this.refresh(s.id);
          return s.id;
        });
      case "refresh":
        return this.write(() => this.refresh(sourceArg.parse(params).sid));
      case "settings":
        return this.write(async () => {
          const { sid, ...patch } = sourceArg
            .extend({ name: z.string(), auto: z.boolean(), excludes: z.array(z.string()) })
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
          this.notify();
          return true;
        });
      default:
        throw new Error("未知的浏览器操作。");
    }
  }
  async close() {
    this.closed = true;
    clearInterval(this.retry);
    for (const id of new Set([...this.watchers.keys(), ...this.timers.keys()])) this.unwatch(id);
    await this.tail;
    this.index.reader.close();
    this.index.db.close();
  }
}

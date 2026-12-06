import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserService } from "../apps/macos/bridge/service.js";
import { renderRecord } from "../packages/core/src/model.js";

interface Doc {
  id: number;
  title: string;
  sid: string;
  rel: string;
  kind: string;
  tags: string[];
  warning: string;
}
interface Results {
  total: number;
  rows: Doc[];
}
interface Source {
  id: string;
  kind: string;
  error: string;
  count: number;
  last: number;
}
let base: string, home: string, folder: string, service: BrowserService;
const query = async (params: Record<string, unknown> = {}) =>
  (await service.call("list", params)) as Results;
const add = async (path = folder) => (await service.call("add", { path })) as string;
const state = async () => (await service.call("library")) as Source[];
const refresh = async (sid: string) =>
  (await service.call("refresh", { sid })) as {
    added: number;
    modified: number;
    removed: number;
    reused: number;
    error: string;
  };
const digest = (s: Buffer) => createHash("sha256").update(s).digest("hex");
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "land-browser-")));
  home = join(base, "state");
  folder = join(base, "虚构资料");
  vi.stubEnv("CONTEXTLAND_HOME", join(base, "registry"));
  await mkdir(folder);
  service = await BrowserService.open(home, "unused-for-text");
});
afterEach(async () => {
  await service.close();
  vi.unstubAllEnvs();
  await rm(base, { recursive: true, force: true });
});
describe("Mac source browser", () => {
  it("keeps area queries scoped and invalidates cached facets only after changes", async () => {
    const other = join(base, "家庭资料");
    await mkdir(other);
    await writeFile(join(folder, "计划.md"), "准备秋季项目");
    await writeFile(join(other, "录音.wav"), "fictional audio bytes");
    const work = (await service.call("add", { path: folder, area: "work" })) as string;
    const family = (await service.call("add", { path: other, area: "family" })) as string;
    expect(await state()).toMatchObject([{ area: "work" }, { area: "family" }]);
    const facets = (sids: string[]) => service.call("facets", { sids });
    expect(await facets([work])).toMatchObject({
      kinds: [{ kind: "markdown", count: 1 }],
      tags: [],
    });
    expect(await facets([])).toMatchObject({ kinds: [], tags: [] });
    expect((await query({ sids: [], query: "计划" })).total).toBe(0);
    expect((await query({ sid: work, sids: [family] })).total).toBe(0);
    expect(await service.call("changes", { sids: [] })).toEqual([]);
    const file = (await query({ sids: [work] })).rows[0];
    await service.call("tags", { id: file.id, tags: ["复盘"] });
    expect(await facets([work])).toMatchObject({ tags: ["复盘"] });
    expect(await facets([family])).toMatchObject({
      tags: [],
      kinds: [{ kind: "audio", count: 1 }],
    });
    await service.call("settings", {
      sid: family,
      name: "家庭",
      area: "personal",
      auto: false,
      excludes: [],
    });
    await service.close();
    service = await BrowserService.open(home, "unused-for-text");
    expect(await state()).toMatchObject([{ area: "work" }, { area: "personal" }]);
    expect((await query({ sids: [work, family] })).total).toBe(2);
    await service.call("remove", { sid: family });
    expect(await facets([work, family])).toMatchObject({ kinds: [{ kind: "markdown", count: 1 }] });
  });
  it("catalogs large media and archives without reading their contents", async () => {
    for (const file of ["movie.mp4", "tape.mp3", "pack.zip"])
      await writeFile(join(folder, file), "marker-only-in-binary-bytes");
    await add();
    expect((await query()).rows.map((r) => r.kind).sort()).toEqual(["archive", "audio", "video"]);
    expect((await query({ query: "marker-only-in-binary-bytes" })).total).toBe(0);
    for (const item of (await query()).rows)
      expect(await service.call("detail", { id: item.id })).toMatchObject({ body: "", file: null });
  });
  it("opens an older library and reclassifies unchanged media while preserving notes and history", async () => {
    await writeFile(join(folder, "海岸.mov"), "fictional media");
    const sid = await add();
    const [row] = (await query()).rows;
    await service.call("tags", { id: row.id, tags: ["归档"] });
    const prior = await service.call("changes", { sid });
    await service.close();
    const libraryPath = join(home, "library.json");
    const library = JSON.parse(await readFile(libraryPath, "utf8"));
    delete library.sources[0].area;
    await writeFile(libraryPath, JSON.stringify(library));
    const old = new DatabaseSync(join(home, "index.sqlite"));
    old.prepare("UPDATE docs SET kind='file' WHERE id=?").run(row.id);
    old.close();
    service = await BrowserService.open(home, "unused-for-text");
    expect(await state()).toMatchObject([{ id: sid, area: "unassigned" }]);
    expect(await service.call("refresh", { sid })).toMatchObject({ reused: 1, modified: 0 });
    expect((await query({ kind: "video" })).rows).toMatchObject([{ id: row.id, tags: ["归档"] }]);
    expect(await service.call("changes", { sid })).toEqual(prior);
  });
  it("lists ordinary files, reads CSV text and exposes native previews without indexing binary bytes", async () => {
    for (const name of ["观测图.PNG", "交班表.xlsx", "样本.bin", "无扩展名"])
      await writeFile(join(folder, name), Buffer.from("文件内的虚构标记"));
    await writeFile(join(folder, "读数.csv"), "站点,数值\n北堤,1.38");
    await add();
    expect((await query()).total).toBe(5);
    expect((await query({ query: "北堤" })).rows).toMatchObject([{ kind: "text" }]);
    expect((await query({ query: "虚构标记" })).total).toBe(0);
    for (const kind of ["image", "office"]) {
      const { id, rel } = (await query({ kind })).rows[0];
      expect(await service.call("detail", { id })).toMatchObject({
        body: "",
        file: join(folder, rel),
      });
    }
    expect((await query({ kind: "file" })).total).toBe(2);
  });
  it("adds folder and Git worktree independently, scopes identical paths, and disconnects read-only", async () => {
    const second = join(base, "worktree");
    await mkdir(second);
    await writeFile(join(second, ".git"), "gitdir: ../fictional\n");
    const file = join(folder, "同名.md");
    await writeFile(file, "# 松岛\n甲地正文");
    await writeFile(join(second, "同名.md"), "# 灯塔\n乙地正文");
    const before = digest(await readFile(file));
    const one = await add();
    expect(await add()).toBe(one);
    const two = await add(second);
    expect((await state()).map((s) => s.kind)).toEqual(["folder", "git"]);
    expect((await query({ query: "正文" })).total).toBe(2);
    expect((await query({ sid: two, query: "甲地" })).total).toBe(0);
    const id = (await query({ sid: one })).rows[0].id;
    await service.call("tags", { id, tags: ["待复核"] });
    await service.call("remove", { sid: one });
    expect(await readdir(folder)).toEqual(["同名.md"]);
    expect(digest(await readFile(file))).toBe(before);
    expect((await query()).rows.map((d) => d.sid)).toEqual([two]);
  });
  it("searches literal Chinese short terms, trigram phrases, Unicode normalization, quotes and punctuation", async () => {
    await writeFile(join(folder, "a.md"), '# 日志\n潮位变化值，a%b_c，Café，字"词，ALPHA');
    await add();
    for (const term of [
      "潮",
      "潮位",
      "位变化",
      "变化值",
      "%",
      "a%b",
      "_c",
      '字"词',
      "cafe\u0301",
      "alpha",
    ])
      expect((await query({ query: term })).total, term).toBe(1);
    for (const term of ["aZZb", "[xy]", "missing", '" OR NEAR(a,b)'])
      expect((await query({ query: term })).total, term).toBe(0);
  });
  it("retains intrinsic and local tags; restarts from cache and rebuilds corrupt or missing indexes from originals", async () => {
    await writeFile(join(folder, "a.md"), "---\ntags: [原文]\n---\n正文");
    const sid = await add(),
      id = (await query()).rows[0].id;
    await service.call("tags", { id, tags: ["本机", "本机"] });
    expect((await query({ tag: "本机" })).rows[0].tags).toEqual(["原文", "本机"]);
    for (const fate of ["cached", "missing", "corrupt"]) {
      await service.close();
      if (fate === "missing") await rm(join(home, "index.sqlite"));
      if (fate === "corrupt")
        await writeFile(join(home, "index.sqlite"), "fictional damaged cache");
      service = await BrowserService.open(home, "unused-for-text");
      if (fate !== "cached") {
        expect((await query()).total).toBe(0);
        await refresh(sid);
      }
      expect((await query({ query: "本机", tag: "原文" })).total).toBe(1);
      expect((await state())[0].id).toBe(sid);
    }
  });
  it("reports incremental changes exactly once, removes stale hits and retains offline data", async () => {
    const file = join(folder, "a.txt");
    await writeFile(file, "初版红色");
    const sid = await add();
    expect(await refresh(sid)).toMatchObject({ reused: 1, added: 0, removed: 0, modified: 0 });
    await writeFile(file, "新版蓝色");
    await writeFile(join(folder, "b.txt"), "蓝色");
    expect(await refresh(sid)).toMatchObject({ added: 1, modified: 1, removed: 0 });
    expect((await query({ query: "初版红色" })).total).toBe(0);
    const count = ((await service.call("changes")) as unknown[]).length;
    await rename(folder, join(base, "移动"));
    expect((await refresh(sid)).error).not.toBe("");
    expect((await query()).total).toBe(2);
    expect(((await service.call("changes")) as unknown[]).length).toBe(count);
    await rename(join(base, "移动"), folder);
    await rm(file);
    expect(await refresh(sid)).toMatchObject({ removed: 1, reused: 1, error: "" });
    expect((await query()).total).toBe(1);
  });
  it("filters subdirectories including descendants, preserves settings, and pages without repeated rows", async () => {
    await mkdir(join(folder, "手册", "甲"), { recursive: true });
    await mkdir(join(folder, ".hidden"));
    await mkdir(join(folder, "nested"));
    await mkdir(join(folder, "nested", ".git"));
    await writeFile(join(folder, ".hidden", "a.md"), "隐藏");
    await writeFile(join(folder, "nested", "b.txt"), "嵌套");
    await Promise.all(
      Array.from({ length: 85 }, (_, i) =>
        writeFile(join(folder, "手册", "甲", `${String(i)}.md`), `# 文件 ${i}`),
      ),
    );
    await writeFile(join(folder, "备注.txt"), "主要备注");
    const sid = await add();
    const p = await query({ folder: "手册", kind: "markdown" });
    expect(p.total).toBe(85);
    expect(p.rows).toHaveLength(80);
    const rest = await query({ folder: "手册", kind: "markdown", offset: 80 });
    expect(new Set([...p.rows, ...rest.rows].map((r) => r.id)).size).toBe(85);
    expect((await query()).total).toBe(86);
    await service.call("settings", { sid, name: "观察站", auto: false, excludes: ["手册"] });
    expect((await query()).rows.map((r) => r.rel)).toEqual(["备注.txt"]);
    expect(await state()).toMatchObject([{ name: "观察站", auto: false, excludes: ["手册"] }]);
  });
  it("uses Core record metadata and scoped links, verifies an original against its manifest", async () => {
    await mkdir(join(folder, "records"));
    await mkdir(join(folder, "sources"));
    await mkdir(join(folder, "storage"));
    await writeFile(
      join(folder, "contextland.yaml"),
      '{"schema_version":1,"id":"ws_demo","name":"虚构","template":"personal","default_sensitivity":"internal","storage":"default"}',
    );
    const data = Buffer.from("现场证据");
    await writeFile(join(folder, "storage", "e.txt"), data);
    const source = {
      schema_version: 1,
      id: "src_orig",
      type: "file",
      filename: "e.txt",
      media_type: "text/plain",
      storage: "default",
      mode: "reference",
      object_key: "e.txt",
      sha256: digest(data),
      bytes: data.length,
      created_at: "2026-06-01",
      sensitivity: "internal",
    };
    await writeFile(join(folder, "sources", "e.yaml"), JSON.stringify(source));
    await writeFile(
      join(folder, "records", "a.md"),
      renderRecord(
        {
          schema_version: 1,
          id: "rec_one",
          title: "复核结论",
          type: "decision",
          tags: ["核对"],
          status: "active",
          sensitivity: "internal",
          created_at: "2026-06-01",
          updated_at: "2026-06-02",
          sources: ["src_orig"],
        },
        "正文",
      ),
    );
    await add();
    expect((await state())[0].kind).toBe("contextland");
    const record = (await query({ kind: "record" })).rows[0],
      manifest = (await query({ kind: "manifest" })).rows[0];
    expect(await service.call("detail", { id: record.id })).toMatchObject({
      body: "正文",
      meta: { key: "rec_one", level: "internal" },
      links: [{ id: manifest.id, key: "src_orig" }],
    });
    expect(await service.call("detail", { id: manifest.id })).toMatchObject({
      backlinks: [{ id: record.id, key: "rec_one" }],
      moreBacklinks: false,
    });
    const other = join(base, "另一个交接项目");
    await mkdir(other);
    await writeFile(join(other, "other.md"), await readFile(join(folder, "records", "a.md")));
    await add(other);
    expect(await service.call("detail", { id: manifest.id })).toMatchObject({
      backlinks: [{ id: record.id, key: "rec_one" }],
    });
    expect(await service.call("locate", { id: manifest.id, original: true })).toBe(
      join(folder, "storage", "e.txt"),
    );
    await writeFile(join(folder, "storage", "e.txt"), "其他内容");
    await expect(service.call("locate", { id: manifest.id, original: true })).rejects.toThrow(
      /integrity mismatch/,
    );
    const updated = Buffer.from("其他内容");
    await writeFile(
      join(folder, "sources", "e.yaml"),
      JSON.stringify({ ...source, sha256: digest(updated), bytes: updated.length }),
    );
    await expect(service.call("locate", { id: manifest.id, original: true })).rejects.toThrow(
      "请刷新来源",
    );
    await refresh(record.sid);
    expect(await service.call("locate", { id: manifest.id, original: true })).toBe(
      join(folder, "storage", "e.txt"),
    );
  });
  it("serializes simultaneous registrations and label changes without losing either document's tags", async () => {
    for (const file of ["a.md", "b.md"]) await writeFile(join(folder, file), `# ${file}`);
    const ids = await Promise.all([add(), add()]);
    expect(ids[0]).toBe(ids[1]);
    expect(await state()).toHaveLength(1);
    const { rows } = await query();
    await Promise.all(rows.map((d) => service.call("tags", { id: d.id, tags: [d.rel] })));
    for (const d of rows)
      expect((await query({ tag: d.rel })).rows.map((r) => r.id)).toEqual([d.id]);
  });
  it.skipIf(process.platform === "win32")(
    "skips links outside the source and rejects a replaced file when revealing it",
    async () => {
      const outside = join(base, "outside.md");
      await writeFile(outside, "仅限外部");
      await symlink(outside, join(folder, "s.md"));
      await writeFile(join(folder, "real.md"), "可见");
      const sid = await add();
      expect((await query()).total).toBe(1);
      const id = (await query()).rows[0].id;
      await rm(join(folder, "real.md"));
      await symlink(outside, join(folder, "real.md"));
      await expect(service.call("locate", { id })).rejects.toThrow();
      await refresh(sid);
      expect((await query({ query: "仅限外部" })).total).toBe(0);
    },
  );
  it("copies an invalid record's raw text into a warning preview and bounds oversized text", async () => {
    await writeFile(join(folder, "bad.md"), "---\nid: rec_bad\n---\n原始内容");
    await writeFile(join(folder, "large.txt"), "a".repeat(4 * 1024 * 1024 + 1));
    await add();
    const bad = (await query({ query: "原始内容" })).rows[0];
    expect(bad.warning).toContain("解析");
    const large = (await query({ query: "large" })).rows[0];
    expect(large.warning).toContain("4 MiB");
  });
  it.skipIf(process.platform !== "darwin")(
    "detects an external write through the real recursive watcher and respects manual mode",
    async () => {
      await mkdir(join(folder, "inner"));
      const file = join(folder, "inner", "a.md");
      await writeFile(file, "# 初版");
      const sid = await add();
      await service.call("start");
      await vi.waitFor(async () => {
        expect((await state())[0].count).toBe(1);
      });
      await new Promise((r) => setTimeout(r, 700));
      await writeFile(file, "# 海岸复核完成");
      await vi.waitFor(async () => expect((await query({ query: "复核完成" })).total).toBe(1), {
        timeout: 6500,
        interval: 100,
      });
      await service.call("settings", { sid, name: "测试", auto: false, excludes: [] });
      await writeFile(file, "# 手动更新");
      await new Promise((r) => setTimeout(r, 850));
      expect((await query({ query: "手动更新" })).total).toBe(0);
      await refresh(sid);
      expect((await query({ query: "手动更新" })).total).toBe(1);
    },
    10000,
  );
});

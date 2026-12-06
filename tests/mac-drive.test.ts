import { randomUUID } from "node:crypto";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as desktopMetadata from "../apps/macos/bridge/desktop-files.js";
import type { DriveAccess } from "../apps/macos/bridge/drive-client.js";
import {
  type Account,
  desktopMounts,
  folderMime,
  pointer,
  type RemoteFile,
} from "../apps/macos/bridge/drive-types.js";
import { fileFormat } from "../apps/macos/bridge/file-format.js";
import { BrowserService } from "../apps/macos/bridge/service.js";
import { parseEntry } from "../packages/core/src/catalog.js";

const account = { name: "FictionalTides", managed: false };
const cloud = { account, rootId: "root", folder: "station", parent: "root" };
const mime = "application/vnd.google-apps.";
function file(id: string, name: string, kind: string, parent = "station"): RemoteFile {
  return {
    id,
    name,
    mimeType: kind,
    parents: [parent],
    modifiedTime: "2026-01-05T00:00:00Z",
    version: "1",
  };
}
class FixtureDrive implements DriveAccess {
  docs = [
    file("station", "虚构观测站", folderMime, "root"),
    file("elsewhere", "别馆", folderMime, "root"),
    file("north", "北堤", folderMime),
    file("one", "交接约定", `${mime}document`),
    file("two", "交接约定", `${mime}document`, "north"),
    file("sheet", "读数", `${mime}spreadsheet`),
    file("slides", "演示", `${mime}presentation`),
    file("image", "示意.png", "image/png"),
    file("outside", "别馆私藏", `${mime}document`, "elsewhere"),
  ];
  reads: string[] = [];
  error = "";
  afterFetch?: () => void;
  async accounts() {
    return [account];
  }
  async root() {
    return "root";
  }
  async signIn() {
    return account;
  }
  cancel() {}
  async forget() {}
  async children(_a: Account, parents: string[], onlyFolders = false) {
    if (this.error) throw Error(this.error);
    return this.docs
      .filter(
        (f) =>
          parents.some((p) => f.parents?.includes(p)) &&
          (!onlyFolders || f.mimeType === folderMime),
      )
      .map((f) => ({ ...f }));
  }
  folders(a: Account, p: string) {
    return this.children(a, [p], true);
  }
  async fetch(_a: Account, f: RemoteFile, dest: string, fmt: string) {
    this.reads.push(`${f.id}.${fmt}`);
    await writeFile(dest, f.id === "sheet" ? "潮标\t观测值" : "潮标采用北堤基准。");
    this.afterFetch?.();
  }
}
interface Row {
  id: number;
  sid: string;
  rel: string;
  title: string;
  tags: string[];
  kind: string;
}
interface Full {
  item: Row;
  meta: { driveID: string; webURL?: string; contentLoaded?: boolean; onlineOnly?: boolean };
  stamp: string;
  body: string;
  warning?: string;
  file?: string;
}
let base: string, home: string, service: BrowserService, drive: FixtureDrive;
const list = async (p: Record<string, unknown> = {}) =>
  ((await service.call("list", p)) as { rows: Row[] }).rows;
const detail = async (id: number) => (await service.call("detail", { id })) as Full;
const add = async () => (await service.call("drive-add", { cloud, name: "观测资料" })) as string;
const read = (id: number) => service.call("drive-read", { id });
const refresh = (sid: string) => service.call("refresh", { sid });
const note = (d: Full, excerpt = "") => ({
  id: d.item.id,
  sourceID: d.item.sid,
  stamp: d.stamp,
  recordID: randomUUID(),
  title: "交接依据",
  conclusion: "下次观测沿用北堤基准。",
  excerpt,
});
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "land-drive-")));
  home = join(base, "state");
  vi.stubEnv("CONTEXTLAND_HOME", join(base, "registry"));
  vi.stubEnv("HOME", base);
  drive = new FixtureDrive();
  service = await BrowserService.open(home, join(base, "pdf-text"), () => {}, drive);
});
afterEach(async () => {
  await service.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(base, { force: true, recursive: true });
});
describe("Google Drive and portable context", () => {
  it("connects a chosen subtree once, preserves duplicate names, and fetches no body on discovery", async () => {
    const sid = await add();
    expect(await add()).toBe(sid);
    expect(await service.call("drive-folders", { account, parent: "root" })).toHaveLength(2);
    const rows = await list({ sid });
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.rel)).toContain("北堤/交接约定");
    expect((await list({ folder: "北堤" })).map((r) => r.rel)).toEqual(["北堤/交接约定"]);
    expect(await list({ query: "北堤基准" })).toEqual([]);
    expect(drive.reads).toEqual([]);
    expect(await service.call("library")).toMatchObject([
      { kind: "drive", provider: "drive-cloud", count: 5 },
    ]);
    expect(await detail(rows.filter((r) => r.kind === "image")[0].id)).toMatchObject({
      file: null,
      body: "",
    });
    expect(drive.reads).toEqual([]);
  });
  it.each([
    ["image", "png", "image/png"],
    ["office", "docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ])(
    "downloads the chosen %s once, retains its offline preview and discards it on version change",
    async (kind, ext, mimeType) => {
      const original = file("visual", `复核原图.${ext}`, mimeType);
      drive.docs.push(original);
      const sid = await add();
      const [row] = await list({ query: "复核原图" });
      expect(row.kind).toBe(kind);
      expect((await detail(row.id)).file).toBeNull();
      expect(drive.reads).toEqual([]);
      await read(row.id);
      const loaded = await detail(row.id);
      expect(loaded.file?.endsWith(`.${ext}`)).toBe(true);
      const cached = loaded.file as string;
      expect(await readFile(cached, "utf8")).toBe("潮标采用北堤基准。");
      expect(loaded.body).toBe("");
      expect(await list({ query: "潮标采用" })).toEqual([]);
      await expect(service.call("context-note", note(loaded, "潮标采用"))).rejects.toThrow("逐字");
      drive.error = "离线";
      await refresh(sid);
      await service.close();
      service = await BrowserService.open(home, join(base, "pdf-text"), () => {}, drive);
      expect((await detail(row.id)).file).toBe(cached);
      expect(drive.reads).toEqual([`visual.${ext}`]);
      drive.error = "";
      original.version = "2";
      await refresh(sid);
      expect((await detail(row.id)).file).toBeNull();
      await expect(access(cached)).rejects.toMatchObject({ code: "ENOENT" });
    },
  );
  it("leaves unsupported and oversized cloud files discoverable without downloading their bytes", async () => {
    drive.docs.push(file("unknown", "样本.bin", "application/octet-stream"));
    drive.docs.push(file("movie", "海岸.mov", "video/quicktime"));
    drive.docs.push({
      ...file("large", "超限.png", "image/png"),
      size: String(32 * 1024 * 1024 + 1),
    });
    await add();
    const [movie] = await list({ kind: "video" });
    expect((await detail(movie.id)).file).toBeNull();
    await expect(read(movie.id)).rejects.toThrow("格式");
    await expect(read((await list({ kind: "drivefile" }))[0].id)).rejects.toThrow("格式");
    await expect(read((await list({ query: "超限" }))[0].id)).rejects.toThrow("上限");
    expect(drive.reads).toEqual([]);
  });
  it("upgrades a cached filename-only image without losing its ID or labels or reporting a file edit", async () => {
    const sid = await add();
    const [row] = await list({ kind: "image" });
    await service.call("tags", { id: row.id, tags: ["复核"] });
    await service.close();
    const db = new DatabaseSync(join(home, "index.sqlite"));
    db.prepare("UPDATE docs SET kind='drivefile' WHERE id=?").run(row.id);
    db.close();
    service = await BrowserService.open(home, join(base, "pdf-text"), () => {}, drive);
    const history = await service.call("changes", { sid });
    expect(await refresh(sid)).toMatchObject({ added: 0, modified: 0, reused: 5 });
    expect(await list({ kind: "image", tag: "复核" })).toMatchObject([{ id: row.id }]);
    expect(await service.call("changes", { sid })).toEqual(history);
    expect(drive.reads).toEqual([]);
  });
  it.each([
    ["gdoc", "one.txt"],
    ["gsheet", "sheet.tsv"],
    ["gslides", "slides.txt"],
  ])("indexes %s only on demand", async (kind, expected) => {
    await add();
    const row = (await list({ kind })).filter((r) => !r.rel.includes("/"))[0];
    await read(row.id);
    expect(drive.reads).toEqual([expected]);
    expect(await list({ query: "潮标" })).toHaveLength(1);
    const d = await detail(row.id);
    expect(d.meta.contentLoaded).toBe(true);
    if (kind === "gsheet")
      expect(d.item).toMatchObject({ warning: expect.stringContaining("首张工作表") });
  });
  it("exports a Core record with a verified quote, original URL and content hash", async () => {
    await add();
    const row = (await list({ kind: "gdoc" }))[0];
    await read(row.id);
    const d = await detail(row.id);
    await service.call("tags", { id: row.id, tags: ["已核对"] });
    const args = note(d, "潮标采用北堤基准。");
    const md = (await service.call("context-note", args)) as string;
    expect(parseEntry("records/evidence.md", md)).toMatchObject({
      kind: "record",
      meta: { sensitivity: "private", tags: ["已核对"], title: "交接依据" },
    });
    for (const s of [
      "> 潮标采用北堤基准。",
      d.meta.driveID,
      d.meta.webURL,
      "2026-01-05",
      "SHA-256",
    ])
      expect(md).toContain(s);
    await expect(
      service.call("context-note", { ...args, excerpt: "此句不是原文" }),
    ).rejects.toThrow("逐字");
    await expect(service.call("context-note", { ...args, stamp: "older" })).rejects.toThrow("版本");
    await expect(service.call("context-note", { ...args, sourceID: "other" })).rejects.toThrow();
  });
  it("preserves ID, tags and cache across a rename, and drops obsolete contents on revision", async () => {
    const sid = await add();
    const row = (await list({ folder: "北堤" }))[0];
    await read(row.id);
    await service.call("tags", { id: row.id, tags: ["留存"] });
    const src = drive.docs.filter((f) => f.id === "two")[0];
    src.name = "新约定";
    await refresh(sid);
    expect(await list({ tag: "留存" })).toMatchObject([{ id: row.id, rel: "北堤/新约定" }]);
    expect(await list({ query: "北堤基准" })).toHaveLength(1);
    const old = note(await detail(row.id));
    src.version = "2";
    await refresh(sid);
    expect(await list({ query: "北堤基准" })).toHaveLength(0);
    await expect(service.call("context-note", old)).rejects.toThrow("版本");
    expect(await service.call("changes", { sid })).toEqual(
      expect.arrayContaining([expect.objectContaining({ doc: row.id, rel: "北堤/新约定" })]),
    );
  });
  it("discards a preview if its version changes during export", async () => {
    await add();
    const row = (await list({ folder: "北堤" }))[0];
    drive.afterFetch = () => {
      drive.docs.filter((f) => f.id === "two")[0].version = "2";
    };
    await expect(read(row.id)).rejects.toThrow("已变动");
    expect((await detail(row.id)).body).toBe("");
  });
  it("keeps last successful data through quota, restart, loss of folder access, and recovery", async () => {
    const sid = await add();
    const row = (await list({ kind: "gdoc" }))[0];
    await read(row.id);
    drive.error = "Google Drive 配额暂时受限";
    expect(await refresh(sid)).toMatchObject({ error: drive.error });
    await service.close();
    service = await BrowserService.open(home, join(base, "pdf-text"), () => {}, drive);
    expect(await list({ query: "北堤基准" })).toMatchObject([{ id: row.id }]);
    expect((await detail(row.id)).meta.webURL).toContain("https://drive.google.com/");
    drive.error = "";
    const [folder] = drive.docs.splice(0, 1);
    expect(await refresh(sid)).toMatchObject({ error: expect.stringContaining("访问权限") });
    drive.docs.push(folder);
    expect(await refresh(sid)).toMatchObject({ error: "", reused: 5 });
  });
  it("rolls back a failed new source and removes local cache on disconnect", async () => {
    drive.error = "离线";
    await expect(add()).rejects.toThrow("离线");
    expect(await service.call("library")).toEqual([]);
    drive.error = "";
    const sid = await add();
    await service.call("remove", { sid });
    expect(await list()).toEqual([]);
    expect(drive.docs).toHaveLength(9);
  });
  it("promotes an existing v0.1 mounted folder, preserves tags and skips online-only file contents", async () => {
    const mount = join(base, "Library/CloudStorage/GoogleDrive-Example");
    await mkdir(mount, { recursive: true });
    const stable = join(mount, "offline.txt");
    await writeFile(stable, "正文不应被读取");
    await writeFile(
      join(mount, "原稿.gdoc"),
      JSON.stringify({ url: "https://docs.google.com/document/d/FictionalABC/edit" }),
    );
    vi.spyOn(desktopMetadata, "desktopFiles").mockImplementation(
      async (_root, paths) =>
        new Map(paths.map((rel) => [rel, { onlineOnly: rel === "offline.txt" }])),
    );
    await writeFile(join(mount, "手绘图.psd"), "binary fixture");
    const sid = "fictional-legacy";
    await service.close();
    await writeFile(
      join(home, "library.json"),
      JSON.stringify({
        version: 1,
        sources: [
          {
            id: sid,
            root: mount,
            name: "已有来源",
            kind: "folder",
            auto: false,
            excludes: [],
            labels: { "原稿.gdoc": ["旧标签"] },
          },
        ],
      }),
    );
    service = await BrowserService.open(home, join(base, "pdf-text"), () => {}, drive);
    expect(await desktopMounts(base)).toHaveLength(1);
    expect(await refresh(sid)).toMatchObject({ error: "" });
    expect(await service.call("library")).toMatchObject([
      { id: sid, provider: "drive-desktop", count: 3 },
    ]);
    expect(await list({ kind: "drivefile" })).toMatchObject([{ title: "手绘图.psd" }]);
    const row = (await list({ tag: "旧标签" }))[0];
    expect((await detail(row.id)).meta).toMatchObject({
      driveID: "FictionalABC",
      webURL: "https://docs.google.com/document/d/FictionalABC/edit",
    });
    expect(await list({ query: "正文不应被读取" })).toEqual([]);
    expect((await detail((await list({ kind: "text" }))[0].id)).meta.onlineOnly).toBe(true);
  });
  it("reconnects a moved source by folder ID and restores the prior binding after a failed selection", async () => {
    const sid = await add();
    const r = (await list({ folder: "北堤" }))[0];
    await service.call("tags", { id: r.id, tags: ["保留判断"] });
    drive.docs[0].parents = ["elsewhere"];
    expect(await refresh(sid)).toMatchObject({ error: expect.stringContaining("已移动") });
    expect(
      await service.call("drive-add", {
        cloud: { ...cloud, parent: "elsewhere" },
        name: "当前名称",
      }),
    ).toBe(sid);
    expect(await list({ tag: "保留判断" })).toMatchObject([{ id: r.id }]);
    await expect(
      service.call("drive-add", { cloud: { ...cloud, parent: "invalid" }, name: "错误位置" }),
    ).rejects.toThrow("已移动");
    expect(await refresh(sid)).toMatchObject({ error: "", reused: 5 });
  });
  it("avoids attributing the previous desktop body to a different online-only Drive ID", async () => {
    const folder = join(base, "mirror");
    await mkdir(folder);
    await writeFile(join(folder, "判断.txt"), "不可串用的旧正文");
    const status = vi
      .spyOn(desktopMetadata, "desktopFiles")
      .mockResolvedValue(new Map([["判断.txt", { driveID: "OldFictionalID", onlineOnly: false }]]));
    const sid = (await service.call("add", { path: folder, driveDesktop: true })) as string;
    const r = (await list({ sid }))[0];
    expect((await detail(r.id)).body).toContain("旧正文");
    status.mockResolvedValue(
      new Map([["判断.txt", { driveID: "NewFictionalID", onlineOnly: true }]]),
    );
    await refresh(sid);
    expect(await detail(r.id)).toMatchObject({
      body: "",
      meta: { driveID: "NewFictionalID", onlineOnly: true },
    });
  });
  it("refreshes the bundled sample in place after an application bundle replacement", async () => {
    const contents = join(base, "ContextLand.app/Contents");
    const demo = join(contents, "Resources/Demo");
    await mkdir(demo, { recursive: true });
    await writeFile(join(demo, "example.txt"), "初版虚构示例");
    await service.close();
    service = await BrowserService.open(home, join(contents, "Helpers/pdf-text"), () => {}, drive);
    const sid = (await service.call("add", { path: demo })) as string;
    await rename(demo, `${demo}-old`);
    await mkdir(demo);
    await writeFile(join(demo, "example.txt"), "新版虚构示例");
    expect(await refresh(sid)).toMatchObject({ error: "" });
    expect(await list({ sid, query: "新版虚构示例" })).toHaveLength(1);
  });
  it("retains the restricted sensitivity of a source record in the exported note", async () => {
    const dir = join(base, "restricted-fixture");
    await mkdir(dir);
    await writeFile(
      join(dir, "brief.md"),
      "---\nschema_version: 1\nid: rec_fictional\ntype: note\ntitle: 复核备忘\ntags: []\nstatus: active\nsensitivity: restricted\ncreated_at: 2026-01-05\nupdated_at: 2026-01-05\nsources: []\n---\n\n虚构结论。",
    );
    const sid = await service.call("add", { path: dir });
    const d = await detail((await list({ sid }))[0].id);
    const md = (await service.call("context-note", note(d))) as string;
    expect(parseEntry("records/derived.md", md)).toMatchObject({
      kind: "record",
      meta: { sensitivity: "restricted" },
    });
  });
  it("treats a Drive shortcut named like a PDF as metadata", () => {
    expect(
      fileFormat({ name: "private.pdf", mimeType: "application/vnd.google-apps.shortcut" }),
    ).toEqual({ kind: "drivefile", extension: "" });
  });
  it("only cites supported Google URLs and valid IDs in desktop shortcuts", () => {
    expect(
      pointer('{"url":"https://docs.google.com.untrusted.invalid/d/X/edit"}').webURL,
    ).toBeUndefined();
    expect(pointer('{"url":"file:///tmp/X"}').webURL).toBeUndefined();
    expect(
      pointer('{"url":"https://docs.google.com@invalid.test/x","doc_id":"GoodID"}').webURL,
    ).toBe("https://drive.google.com/open?id=GoodID");
    expect(pointer("garbled")).toEqual({});
  });
});

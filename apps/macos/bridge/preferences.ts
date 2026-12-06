import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { atomic, hasCode, info, within } from "../../../packages/core/src/files.js";
import { type Cloud, cloudSchema, desktopMounts, inMount } from "./drive-types.js";

const nameSchema = z.string().trim().min(1).max(120);
const tagsSchema = z.array(z.string().trim().min(1).max(64)).max(40);
const folderSchema = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^/\p{Cc}]+$/u);
export const areaSchema = z.enum(["personal", "family", "work", "learning", "unassigned"]);
type Area = z.infer<typeof areaSchema>;
const sourceSchema = z.object({
  id: z.string(),
  name: nameSchema,
  area: areaSchema.optional(),
  root: z.string(),
  kind: z.enum(["folder", "git", "contextland", "drive"]),
  provider: z.enum(["drive-desktop", "drive-cloud"]).optional(),
  cloud: cloudSchema.optional(),
  auto: z.boolean(),
  excludes: z.array(folderSchema),
  labels: z.record(z.string(), tagsSchema),
});
const librarySchema = z.object({ version: z.literal(1), sources: z.array(sourceSchema) });
export type LibrarySource = z.infer<typeof sourceSchema>;
export type Library = z.infer<typeof librarySchema>;
export const cleanTags = (tags: unknown) => [...new Set(tagsSchema.parse(tags))];

export class Preferences {
  private constructor(
    readonly home: string,
    public library: Library,
  ) {}
  static async open(home: string) {
    await mkdir(home, { recursive: true, mode: 0o700 });
    const canonical = await realpath(home);
    try {
      const content = await readFile(join(canonical, "library.json"), "utf8");
      const library = librarySchema.parse(JSON.parse(content));
      const prefs = new Preferences(canonical, library);
      const mounts = await desktopMounts();
      const upgraded = library.sources.map((s) =>
        !s.provider && inMount(s.root, mounts) ? { ...s, provider: "drive-desktop" as const } : s,
      );
      if (upgraded.some((s, i) => s !== library.sources[i])) await prefs.save(upgraded);
      return prefs;
    } catch (error) {
      if (!hasCode(error, "ENOENT"))
        throw new Error("资料库配置无法读取，请检查 library.json 或恢复备份。");
      return new Preferences(canonical, { version: 1, sources: [] });
    }
  }
  async save(sources: LibrarySource[]) {
    const library = librarySchema.parse({ version: 1, sources });
    await atomic(join(this.home, "library.json"), `${JSON.stringify(library, null, 2)}\n`, true);
    this.library = library;
  }
  get(id: string) {
    const s = this.library.sources.find((s) => s.id === id);
    if (!s) throw new Error("资料来源已断开。");
    return s;
  }
  async add(path: string, name?: string, driveDesktop = false, area?: Area) {
    if (!isAbsolute(path)) throw new Error("请选择文件夹的完整路径。");
    const root = await realpath(resolve(path));
    if (!(await stat(root)).isDirectory()) throw new Error("请选择文件夹。");
    if (within(root, this.home) || within(this.home, root))
      throw new Error("资料来源和应用数据目录需要分别存放。");
    const existing = this.library.sources.find((s) => s.root === root);
    const provider =
      driveDesktop || inMount(root, await desktopMounts()) ? "drive-desktop" : undefined;
    if (existing) {
      if (provider && !existing.provider) {
        const next = { ...existing, provider } as LibrarySource;
        await this.save(this.library.sources.map((s) => (s === existing ? next : s)));
        return next;
      }
      return existing;
    }
    const kind = (await info(join(root, "contextland.yaml")))
      ? "contextland"
      : (await info(join(root, ".git")))
        ? "git"
        : "folder";
    const s = sourceSchema.parse({
      id: randomUUID(),
      root,
      area,
      name: name || basename(root) || root,
      kind,
      provider,
      auto: true,
      excludes: [],
      labels: {},
    });
    await this.save([...this.library.sources, s]);
    return s;
  }
  async addCloud(cloud: Cloud, name: string, area?: Area) {
    const existing = this.library.sources.find(
      (s) =>
        s.cloud?.folder === cloud.folder &&
        s.cloud.account.name === cloud.account.name &&
        s.cloud.account.managed === cloud.account.managed,
    );
    if (existing) {
      const prior = existing.cloud;
      if (
        prior &&
        prior.parent === cloud.parent &&
        prior.rootId === cloud.rootId &&
        prior.resourceKey === cloud.resourceKey
      )
        return existing;
      const next = sourceSchema.parse({ ...existing, cloud });
      await this.save(this.library.sources.map((s) => (s.id === existing.id ? next : s)));
      return next;
    }
    const source = sourceSchema.parse({
      id: randomUUID(),
      name,
      area,
      root:
        cloud.folder === "root"
          ? `${cloud.account.name} · 连接根目录`
          : `https://drive.google.com/drive/folders/${cloud.folder}`,
      kind: "drive",
      provider: "drive-cloud",
      cloud,
      auto: true,
      excludes: [],
      labels: {},
    });
    await this.save([...this.library.sources, source]);
    return source;
  }
  async update(
    id: string,
    patch: Partial<Pick<LibrarySource, "name" | "auto" | "excludes" | "labels" | "area">>,
  ) {
    const next = sourceSchema.parse({ ...this.get(id), ...patch });
    await this.save(this.library.sources.map((s) => (s.id === id ? next : s)));
    return next;
  }
}

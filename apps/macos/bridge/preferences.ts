import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { atomic, hasCode, info, within } from "../../../packages/core/src/files.js";

const nameSchema = z.string().trim().min(1).max(120);
const tagsSchema = z.array(z.string().trim().min(1).max(64)).max(40);
const folderSchema = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^/\p{Cc}]+$/u);
const sourceSchema = z.object({
  id: z.string(),
  name: nameSchema,
  root: z.string(),
  kind: z.enum(["folder", "git", "contextland"]),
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
      return new Preferences(canonical, librarySchema.parse(JSON.parse(content)));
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
  async add(path: string, name?: string) {
    if (!isAbsolute(path)) throw new Error("请选择文件夹的完整路径。");
    const root = await realpath(resolve(path));
    if (!(await stat(root)).isDirectory()) throw new Error("请选择文件夹。");
    if (within(root, this.home) || within(this.home, root))
      throw new Error("资料来源和应用数据目录需要分别存放。");
    const existing = this.library.sources.find((s) => s.root === root);
    if (existing) return existing;
    const kind = (await info(join(root, "contextland.yaml")))
      ? "contextland"
      : (await info(join(root, ".git")))
        ? "git"
        : "folder";
    const s = sourceSchema.parse({
      id: randomUUID(),
      root,
      name: name || basename(root) || root,
      kind,
      auto: true,
      excludes: [],
      labels: {},
    });
    await this.save([...this.library.sources, s]);
    return s;
  }
  async update(
    id: string,
    patch: Partial<Pick<LibrarySource, "name" | "auto" | "excludes" | "labels">>,
  ) {
    const next = sourceSchema.parse({ ...this.get(id), ...patch });
    await this.save(this.library.sources.map((s) => (s.id === id ? next : s)));
    return next;
  }
}

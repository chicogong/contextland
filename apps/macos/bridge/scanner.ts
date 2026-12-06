import { execFile } from "node:child_process";
import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";
import { parseEntry } from "../../../packages/core/src/catalog.js";
import { info, readText } from "../../../packages/core/src/files.js";
import { markdown } from "../../../packages/core/src/model.js";
import { pointer } from "./drive-types.js";
import { fileFormat, previewLimitMiB, visualPreview } from "./file-format.js";
import type { LibrarySource } from "./preferences.js";

const run = promisify(execFile);
const skip = new Set(["node_modules", "storage", "build", "dist", "deriveddata"]);
export async function pdfText(
  tool: string,
  path: string,
): Promise<{ text: string; warning: string }> {
  const { stdout } = await run(tool, [path], { maxBuffer: 10 * 1024 * 1024, timeout: 30000 });
  return JSON.parse(stdout);
}
export function ignored(relative: string, source: LibrarySource) {
  return relative
    .split("/")
    .some((p) => p.startsWith(".") || skip.has(p.toLowerCase()) || source.excludes.includes(p));
}
export async function checkedPath(root: string, rel: string) {
  const path = join(root, rel);
  if ((await realpath(path)) !== path || !(await lstat(path)).isFile())
    throw new Error("原文件路径已变化，请刷新来源。");
  return path;
}
export async function* walk(source: LibrarySource, dir = ""): AsyncGenerator<string> {
  const here = join(source.root, dir);
  if ((await realpath(here)) !== here) throw new Error("目录路径已变化，请检查来源。");
  const entries = await readdir(here, { withFileTypes: true });
  if (dir && entries.some((e) => e.name === ".git" || e.name === "contextland.yaml")) return;
  for (const entry of entries) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (ignored(rel, source) || entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) yield* walk(source, rel);
    else if (entry.isFile() && rel !== "contextland.yaml") yield rel;
  }
}
export interface Metadata {
  driveID?: string;
  webURL?: string;
  drivePath?: string;
  revision?: string;
  parent?: string;
  resourceKey?: string;
  mime?: string;
  contentLoaded?: boolean;
  contentHash?: string;
  cacheFile?: string;
  cacheExtension?: string;
  onlineOnly?: boolean;
  key?: string;
  level?: string;
  recordType?: string;
  status?: string;
  links?: string[];
  objectKey?: string;
  digest?: string;
}
export interface Content {
  title: string;
  kind: string;
  body: string;
  intrinsic: string[];
  meta: Metadata;
  warning: string;
}
export async function inspect(
  source: LibrarySource,
  rel: string,
  bytes: number,
  pdfTool: string,
): Promise<Content> {
  const ext = extname(rel).toLowerCase();
  const format = fileFormat({ name: rel });
  const manifest = source.kind === "contextland" && /^(sources|entities)\/.+\.ya?ml$/.test(rel);
  const plainTitle = basename(rel, extname(rel));
  const content: Content = {
    title: plainTitle,
    kind: manifest ? "markdown" : format.kind,
    body: "",
    intrinsic: [],
    meta: {},
    warning: "",
  };
  try {
    const file = await checkedPath(source.root, rel);
    if (source.provider === "drive-desktop" && [".gdoc", ".gsheet", ".gslides"].includes(ext)) {
      content.kind = ext.slice(1);
      content.meta = pointer(bytes <= 65536 ? await readText(file) : "");
      content.warning = "桌面版保留此云文档的入口。可打开云端原文，或通过云端连接读取正文。";
      return content;
    }
    if (visualPreview(content.kind) || (!manifest && !format.extension)) {
      content.title = basename(rel);
      if (content.kind === "drivefile") {
        if (source.provider !== "drive-desktop") content.kind = "file";
        content.warning = "此格式已按名称和路径收录。可在 Finder 中查看原件。";
      }
      return content;
    }
    if (content.kind === "pdf") {
      if (bytes > previewLimitMiB("pdf") * 1024 * 1024) {
        content.warning = "PDF 超过 100 MiB，仅索引文件名。";
        return content;
      }
      const pdf = await pdfText(pdfTool, file);
      content.body = pdf.text;
      content.warning = pdf.warning;
      return content;
    }
    const text = await readText(file);
    content.body = text;
    if (content.kind === "text") return content;
    const raw = markdown(text);
    const parsed = parseEntry(rel, text);
    if (parsed?.kind === "record") {
      const m = parsed.meta;
      return {
        ...content,
        kind: "record",
        title: m.title,
        body: parsed.body,
        intrinsic: m.tags,
        meta: {
          key: m.id,
          level: m.sensitivity,
          recordType: m.type,
          status: m.status,
          links: [...m.sources, ...(m.entities || [])],
        },
      };
    }
    if (parsed?.kind === "source") {
      const m = parsed.meta;
      return {
        ...content,
        kind: "manifest",
        title: m.filename,
        body: "",
        meta: { key: m.id, level: m.sensitivity, objectKey: m.object_key, digest: m.sha256 },
      };
    }
    if (parsed?.kind === "entity") {
      const m = parsed.meta;
      return {
        ...content,
        kind: "entity",
        title: m.name,
        body: "",
        meta: { key: m.id, level: m.sensitivity, recordType: m.type },
      };
    }
    const info = raw.meta as { tags?: unknown } | null;
    const userTags = info?.tags;
    const tags =
      typeof userTags === "string"
        ? [userTags]
        : Array.isArray(userTags)
          ? userTags.filter((t): t is string => typeof t === "string")
          : [];
    return {
      ...content,
      title: parsed?.title || plainTitle,
      body: raw.body.trim(),
      intrinsic: tags,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    content.warning = reason.includes("4 MiB")
      ? "文本超过 4 MiB，仅索引文件名。"
      : reason.includes("UTF-8")
        ? "文件不是 UTF-8 文本，仅索引文件名。"
        : ext === ".pdf"
          ? "PDF 文本提取失败。可在阅读器中查看原件。"
          : `文件解析提示 · ${reason}`;
    return content;
  }
}
export async function rootIdentity(source: LibrarySource) {
  const root = await info(source.root);
  if (!root?.isDirectory() || (await realpath(source.root)) !== source.root)
    throw new Error("来源离线或路径已变化。");
  return `${String(root.dev)}:${String(root.ino)}`;
}

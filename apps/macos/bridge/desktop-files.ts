import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { driveFormat } from "./drive-types.js";
import type { Content } from "./scanner.js";
export type FileFacts = { onlineOnly: boolean; driveID?: string };
export async function desktopFiles(root: string, paths: string[], pdfTool: string) {
  const facts = new Map<string, FileFacts>();
  for (let start = 0; start < paths.length; start += 512) {
    const group = paths.slice(start, start + 512);
    const data: FileFacts[] = await new Promise((resolve, reject) => {
      const child = execFile(
        join(dirname(pdfTool), "contextland-drive-key"),
        ["files"],
        { encoding: "utf8", maxBuffer: 1024 * 1024, timeout: 20000 },
        (err, out) => {
          if (err) {
            reject(new Error("无法读取 Drive 文件状态，已保留已有索引。"));
            return;
          }
          try {
            const rows = JSON.parse(out);
            if (!Array.isArray(rows) || rows.length !== group.length) throw Error();
            resolve(rows);
          } catch {
            reject(new Error("Drive 文件状态不完整。"));
          }
        },
      );
      child.stdin?.on("error", () => {});
      child.stdin?.end(JSON.stringify(group.map((rel) => join(root, rel))));
    });
    group.forEach((rel, i) => {
      facts.set(rel, data[i]);
    });
  }
  return facts;
}
export function placeholder(rel: string): Content {
  const ext = rel.split(".").pop()?.toLowerCase();
  const kind =
    ext && ["gdoc", "gsheet", "gslides"].includes(ext)
      ? ext
      : driveFormat({ name: rel, mimeType: "" }).kind;
  return {
    title: rel.split("/").pop() || rel,
    kind,
    body: "",
    intrinsic: [],
    meta: {},
    warning: "此文件仅在云端。可用云端连接读取，或在 Finder 中设为可离线使用后刷新。",
  };
}

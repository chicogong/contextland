import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { sha256 } from "../../../packages/core/src/files.js";
import { renderRecord, today } from "../../../packages/core/src/model.js";
import { safeGoogleLink } from "./drive-types.js";
import { visualPreview } from "./file-format.js";
import type { LibrarySource } from "./preferences.js";
import type { Metadata } from "./scanner.js";

export const noteArgs = z.object({
  id: z.number().int().positive(),
  sourceID: z.string(),
  stamp: z.string(),
  title: z.string().trim().min(1).max(300),
  conclusion: z.string().trim().min(1).max(12000),
  excerpt: z.string().trim().max(12000),
  recordID: z.string().uuid(),
});
export function renderNote(
  db: DatabaseSync,
  source: LibrarySource,
  input: z.infer<typeof noteArgs>,
) {
  const row = db.prepare("SELECT * FROM docs WHERE id=? AND sid=?").get(input.id, input.sourceID);
  if (!row || row.stamp !== input.stamp) throw new Error("资料版本已变动，请重新核对原文后整理。");
  if (input.excerpt && !String(row.body).includes(input.excerpt))
    throw new Error("摘录需要逐字来自当前已索引正文。可将自己的表述放在结论中。");
  const meta: Metadata = JSON.parse(String(row.meta));
  const lines = [input.conclusion];
  if (input.excerpt)
    lines.push(
      "## 原文摘录",
      input.excerpt
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n"),
    );
  const provenance = [
    `- 来源名称　${source.name}`,
    `- 原文标题　${row.title}`,
    `- 来源内路径　${meta.drivePath ?? row.rel}`,
  ];
  const url = safeGoogleLink(meta.webURL);
  if (url) provenance.push(`- 云端原件　<${url}>`);
  if (meta.driveID) provenance.push(`- Google Drive 文件 ID　${meta.driveID}`);
  if (Number(row.modified) > 0)
    provenance.push(`- 原件修改时间　${new Date(Number(row.modified) * 1000).toISOString()}`);
  if (meta.revision) provenance.push(`- 云端版本标记　${meta.revision}`);
  if (meta.contentHash) provenance.push(`- 预览内容 SHA-256　${meta.contentHash}`);
  if (source.cloud && !meta.contentLoaded)
    provenance.push("- 本机核对范围　文件标题、路径与修改信息");
  if (visualPreview(String(row.kind)) && meta.contentLoaded)
    provenance.push("- 预览范围　文件画面，可按名称和路径检索");
  if (meta.contentLoaded && row.kind === "gsheet")
    provenance.push("- 正文快照范围　首张工作表，TSV 格式");
  if (meta.key) provenance.push(`- 上下文标识　${meta.key}`);
  if (!meta.contentHash && String(row.body))
    provenance.push(`- 索引正文 SHA-256　${sha256(String(row.body))}`);
  lines.push("## 原文出处", provenance.join("\n"));
  return renderRecord(
    {
      schema_version: 1,
      id: `rec_${input.recordID}`,
      type: "note",
      title: input.title,
      tags: JSON.parse(String(row.tags)),
      status: "active",
      sensitivity: meta.level === "restricted" ? "restricted" : "private",
      created_at: today(),
      updated_at: today(),
      sources: [],
    },
    lines.join("\n\n"),
  );
}

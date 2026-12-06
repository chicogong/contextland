import { extname } from "node:path";

const previews = [
  ["image", "png", "image/png"],
  ["image", "jpg", "image/jpeg"],
  ["image", "gif", "image/gif"],
  ["image", "heic", "image/heic"],
  ["image", "tiff", "image/tiff"],
  ["office", "docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["office", "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["office", "pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
] as const;

export const visualPreview = (kind: string) => kind === "image" || kind === "office";
export const previewLimitMiB = (kind: string) =>
  kind === "pdf" ? 100 : visualPreview(kind) ? 32 : 4;

export function fileFormat({ name, mimeType = "" }: { name: string; mimeType?: string }) {
  const ext = extname(name).slice(1).toLowerCase();
  if (mimeType === "application/vnd.google-apps.document")
    return { kind: "gdoc", extension: "txt" };
  if (mimeType === "application/vnd.google-apps.spreadsheet")
    return { kind: "gsheet", extension: "tsv" };
  if (mimeType === "application/vnd.google-apps.presentation")
    return { kind: "gslides", extension: "txt" };
  if (mimeType.startsWith("application/vnd.google-apps."))
    return { kind: "drivefile", extension: "" };
  const bySuffix = !mimeType || mimeType === "application/octet-stream";
  if (mimeType.startsWith("video/") || (bySuffix && /^(mov|mp4|m4v|mkv|webm|avi)$/.test(ext)))
    return { kind: "video", extension: "" };
  if (mimeType.startsWith("audio/") || (bySuffix && /^(mp3|m4a|wav|flac|aac|ogg|aiff)$/.test(ext)))
    return { kind: "audio", extension: "" };
  if (
    [
      "application/zip",
      "application/gzip",
      "application/x-7z-compressed",
      "application/x-tar",
    ].includes(mimeType) ||
    (bySuffix && /^(zip|7z|gz|tar|rar|bz2|xz)$/.test(ext))
  )
    return { kind: "archive", extension: "" };
  const native = previews.find(
    ([, suffix, mime]) =>
      mimeType === mime ||
      ((!mimeType || mimeType === "application/octet-stream") &&
        suffix === (ext === "jpeg" ? "jpg" : ext === "tif" ? "tiff" : ext)),
  );
  if (native) return { kind: native[0], extension: native[1] };
  if (mimeType === "application/pdf" || ext === "pdf") return { kind: "pdf", extension: "pdf" };
  if (mimeType === "text/markdown" || ext === "markdown" || ext === "md")
    return { kind: "markdown", extension: "md" };
  if (mimeType.startsWith("text/") || ["txt", "csv", "tsv"].includes(ext))
    return { kind: "text", extension: "txt" };
  return { kind: "drivefile", extension: "" };
}

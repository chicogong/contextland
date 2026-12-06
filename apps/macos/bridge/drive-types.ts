import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { z } from "zod";
import { within } from "../../../packages/core/src/files.js";

export const driveId = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/);
export const accountSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[^:\p{Cc},-][^:\p{Cc},]*$/u),
  managed: z.boolean(),
});
export type Account = z.infer<typeof accountSchema>;
export const cloudSchema = z.object({
  account: accountSchema,
  rootId: driveId,
  folder: driveId,
  parent: driveId.optional(),
  resourceKey: driveId.optional(),
});
export type Cloud = z.infer<typeof cloudSchema>;
export const folderMime = "application/vnd.google-apps.folder";
export function webLink(id: string, key?: string) {
  const url = new URL("https://drive.google.com/open");
  url.searchParams.set("id", driveId.parse(id));
  if (key) url.searchParams.set("resourcekey", driveId.parse(key));
  return url.href;
}
export function safeGoogleLink(candidate: unknown): string | undefined {
  if (typeof candidate !== "string") return;
  try {
    const u = new URL(candidate);
    if (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      ["drive.google.com", "docs.google.com", "sheets.google.com", "slides.google.com"].includes(
        u.hostname,
      )
    )
      return u.href;
  } catch {
    /* Invalid shortcut metadata is treated as unavailable. */
  }
}
export async function desktopMounts(home = process.env.HOME || homedir()) {
  const base = join(home, "Library/CloudStorage");
  let names: string[] = [];
  try {
    names = await readdir(base);
  } catch {
    /* Drive for desktop is optional. */
  }
  const mounts = [];
  for (const name of names.filter((n) => n.startsWith("GoogleDrive-")).sort()) {
    try {
      const root = await realpath(join(base, name));
      mounts.push({ name: name.slice("GoogleDrive-".length) || "Google Drive", root });
    } catch {
      /* Unmounted provider. */
    }
  }
  const legacy = join(home, "Google Drive");
  if (!mounts.length) {
    try {
      const root = await realpath(legacy);
      mounts.push({ name: "Google Drive", root });
    } catch {
      /* No legacy mount. */
    }
  }
  return mounts;
}
export function inMount(root: string, mounts: { root: string }[]) {
  return mounts.some((m) => within(m.root, resolve(root)));
}
export function pointer(text: string) {
  try {
    const p = JSON.parse(text);
    const link = safeGoogleLink(p.url);
    const maybe =
      p.doc_id ??
      p.id ??
      (link
        ? (new URL(link).pathname.match(/\/d\/([A-Za-z0-9_-]+)/)?.[1] ??
          new URL(link).searchParams.get("id"))
        : undefined);
    const id = driveId.safeParse(maybe);
    return {
      driveID: id.success ? id.data : undefined,
      webURL: link ?? (id.success ? webLink(id.data) : undefined),
    };
  } catch {
    return {};
  }
}
export const remoteFileSchema = z.object({
  id: driveId,
  name: z.string().min(1),
  mimeType: z.string(),
  modifiedTime: z.string().optional(),
  version: z.string().optional(),
  size: z.string().optional(),
  md5Checksum: z.string().optional(),
  parents: z.array(z.string()).optional(),
  resourceKey: driveId.optional(),
  webViewLink: z.string().optional(),
});
export type RemoteFile = z.infer<typeof remoteFileSchema>;
export function versionOf(f: RemoteFile) {
  return [f.modifiedTime || "", f.version || "", f.md5Checksum || "", f.size || ""].join("|");
}
export function driveFormat(f: Pick<RemoteFile, "name" | "mimeType">) {
  const mime = f.mimeType,
    name = basename(f.name).toLowerCase();
  if (mime === "application/vnd.google-apps.document") return { kind: "gdoc", extension: "txt" };
  if (mime === "application/vnd.google-apps.spreadsheet")
    return { kind: "gsheet", extension: "tsv" };
  if (mime === "application/vnd.google-apps.presentation")
    return { kind: "gslides", extension: "txt" };
  if (mime.startsWith("application/vnd.google-apps.")) return { kind: "drivefile", extension: "" };
  if (mime === "application/pdf" || name.endsWith(".pdf")) return { kind: "pdf", extension: "pdf" };
  if (mime === "text/markdown" || /\.(markdown|md)$/.test(name))
    return { kind: "markdown", extension: "md" };
  if (mime.startsWith("text/") || name.endsWith(".txt")) return { kind: "text", extension: "txt" };
  return { kind: "drivefile", extension: "" };
}

import { parseDocument, stringify } from "yaml";
import { z } from "zod";

export const template = z.enum(["personal", "family", "team"]);
export const sensitivity = z.enum(["public", "internal", "private", "restricted"]);
const label = z.string().trim().min(1).max(300).regex(/\S/);
const day = z.iso.date();
const id = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9][A-Za-z0-9_-]{0,95}$`));
export const workspaceSchema = z.strictObject({
  schema_version: z.literal(1),
  id: id("ws"),
  name: label,
  template,
  default_sensitivity: sensitivity,
  storage: z.literal("default"),
});
export const entitySchema = z.strictObject({
  schema_version: z.literal(1),
  id: id("ent"),
  type: label,
  name: label,
  sensitivity,
});
export const recordSchema = z.strictObject({
  schema_version: z.literal(1),
  id: id("rec"),
  type: label,
  title: label,
  tags: z.array(label),
  status: z.enum(["active", "archived"]),
  sensitivity,
  created_at: day,
  updated_at: day,
  sources: z.array(id("src")),
  entities: z.array(id("ent")).optional(),
});
export const sourceSchema = z.strictObject({
  schema_version: z.literal(1),
  id: id("src"),
  type: z.literal("file"),
  filename: label,
  media_type: label,
  storage: z.literal("default"),
  mode: z.enum(["cas", "reference"]),
  object_key: z.string().min(1).max(2048),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  created_at: day,
  sensitivity,
});
export const schemas = {
  workspace: workspaceSchema,
  entity: entitySchema,
  record: recordSchema,
  source: sourceSchema,
};
export type Workspace = z.infer<typeof workspaceSchema>;
export type Entity = z.infer<typeof entitySchema>;
export type RecordMeta = z.infer<typeof recordSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Template = z.infer<typeof template>;
export type Sensitivity = z.infer<typeof sensitivity>;
export const today = () => new Date().toISOString().slice(0, 10);

export function yaml(text: string): unknown {
  const doc = parseDocument(text, { schema: "core", prettyErrors: false });
  if (doc.errors.length || doc.warnings.length) throw new Error("Invalid YAML or unsupported tag.");
  return doc.toJS({ maxAliasCount: 0 });
}
export function parseAs<T>(schema: z.ZodType<T>, value: unknown, location: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join(".") || "document");
    throw new Error(`Invalid ${location} (${[...new Set(fields)].join(", ")}).`);
  }
  return result.data;
}
export function markdown(text: string) {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return { meta: undefined, body: normalized };
  const match = /^---\n([\s\S]*?)^---(?:\n|$)/m.exec(normalized);
  const marker = /^(?:["']?schema_version["']?\s*:|["']?id["']?\s*:\s*["']?rec_)/m;
  if (!match) {
    if (marker.test(normalized)) throw new Error("Unclosed Markdown frontmatter.");
    return { meta: undefined, body: normalized };
  }
  try {
    const meta = yaml(match[1]);
    return { meta, body: normalized.slice(match[0].length) };
  } catch (error) {
    if (marker.test(match[1])) throw error;
    return { meta: undefined, body: normalized };
  }
}
export function renderRecord(meta: RecordMeta, body: string) {
  return `---\n${stringify(recordSchema.parse(meta)).trimEnd()}\n---\n\n${body.trim()}\n`;
}
export { stringify };

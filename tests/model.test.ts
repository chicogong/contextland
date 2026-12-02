import { describe, expect, it } from "vitest";
import { parseEntry, references } from "../packages/core/src/catalog.js";
import { portable, secretCheck } from "../packages/core/src/files.js";
import {
  markdown,
  type RecordMeta,
  recordSchema,
  renderRecord,
  yaml,
} from "../packages/core/src/model.js";

const record: RecordMeta = {
  schema_version: 1,
  id: "rec_lark",
  title: "云雀",
  type: "decision",
  tags: ["audio"],
  sources: ["src_lark"],
  status: "active",
  sensitivity: "internal",
  created_at: "2026-01-02",
  updated_at: "2026-01-02",
};
describe("open format", () => {
  it("round-trips UTF-8 Markdown, multiline YAML and CRLF", () => {
    const content = renderRecord({ ...record, title: "云雀\n决策" }, "证据\n\n细节");
    const parsed = markdown(content.replaceAll("\n", "\r\n"));
    expect(recordSchema.parse(parsed.meta).title).toBe("云雀\n决策");
    expect(parsed.body.trim()).toBe("证据\n\n细节");
  });
  it("accepts a horizontal rule in ordinary notes and detects truncated managed notes", () => {
    expect(markdown("---\n\nA note").body).toContain("A note");
    expect(() => markdown("---\nschema_version: 1\nid: rec_lark")).toThrow(/Unclosed/);
  });
  it("recognizes plain Markdown with independent frontmatter", () => {
    expect(parseEntry("研究/旧笔记.md", "---\ntitle: portable\n---\n# 旧笔记")).toMatchObject({
      kind: "markdown",
      id: "md:研究/旧笔记.md",
    });
  });
  it("rejects invalid dates, unknown versions and duplicate YAML keys", () => {
    expect(recordSchema.safeParse({ ...record, created_at: "2026-02-31" }).success).toBe(false);
    expect(recordSchema.safeParse({ ...record, schema_version: 2 }).success).toBe(false);
    expect(() => yaml("a: 1\na: 2")).toThrow();
  });
  it("rejects missing provenance IDs", () => {
    const item = parseEntry("records/lark.md", renderRecord(record, ""));
    if (!item) throw new Error("fixture");
    expect(() => references([item])).toThrow(/Missing source/);
  });
  it.each([
    "../escape",
    "/absolute",
    "D:/absolute",
    "a\\b",
    "a/CON.txt",
    "a//b",
    "tail.",
    "foo:bar",
  ])("rejects nonportable key %s", (key) => expect(() => portable(key)).toThrow());
  it("guards common credentials without echoing their values", () => {
    const fixture = `ghp_${"a".repeat(36)}`;
    expect(() => secretCheck(fixture)).toThrow(/credential/);
    try {
      secretCheck(fixture);
    } catch (e) {
      expect(String(e)).not.toContain(fixture);
    }
  });
});

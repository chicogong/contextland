import { readFile } from "node:fs/promises";
import { Ajv2020 } from "ajv/dist/2020.js";
import formats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { schemas } from "../packages/core/src/model.js";

const fixtures = {
  workspace: {
    schema_version: 1,
    id: "ws_01",
    name: "云雀",
    template: "family",
    default_sensitivity: "private",
    storage: "default",
  },
  entity: {
    schema_version: 1,
    id: "ent_lark",
    type: "project",
    name: "云雀",
    sensitivity: "internal",
  },
  record: {
    schema_version: 1,
    id: "rec_lark",
    type: "research",
    title: "云雀",
    tags: ["野外"],
    status: "active",
    sensitivity: "internal",
    created_at: "2024-02-29",
    updated_at: "2024-03-01",
    sources: ["src_01"],
    entities: ["ent_lark"],
  },
  source: {
    schema_version: 1,
    id: "src_01",
    type: "file",
    filename: "报告.txt",
    media_type: "text/plain",
    storage: "default",
    mode: "reference",
    object_key: "往期/报告.txt",
    sha256: "a".repeat(64),
    bytes: 10,
    created_at: "2026-06-30",
    sensitivity: "private",
  },
};
describe("public JSON schemas", () => {
  const ajv = new Ajv2020();
  formats.default(ajv);
  it.each(Object.keys(fixtures) as (keyof typeof fixtures)[])(
    "validates %s independently of the CLI",
    async (kind) => {
      const schema = JSON.parse(
        await readFile(new URL(`../schemas/${kind}.schema.json`, import.meta.url), "utf8"),
      );
      const validate = ajv.compile(schema),
        fixture = fixtures[kind];
      expect(validate(fixture)).toBe(true);
      expect(schemas[kind].safeParse(fixture).success).toBe(true);
      const badField =
        kind === "record"
          ? { updated_at: "2026-02-31" }
          : kind === "source"
            ? { bytes: -1 }
            : kind === "entity"
              ? { name: " " }
              : { template: "unknown" };
      for (const invalid of [
        { ...fixture, id: "wrong" },
        { ...fixture, schema_version: 2 },
        { ...fixture, extra: true },
        { ...fixture, ...badField },
      ]) {
        expect(validate(invalid)).toBe(false);
        expect(schemas[kind].safeParse(invalid).success).toBe(false);
      }
    },
  );
});

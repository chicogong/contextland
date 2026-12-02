import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { schemas } from "../packages/cli/dist/core/src/model.js";

const file = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
for (const [name, model] of Object.entries(schemas)) {
  const schema = {
    ...model.toJSONSchema({ target: "draft-2020-12" }),
    $id: `urn:contextland:v1:${name}`,
    title: `ContextLand ${name}`,
  };
  const encoded = `${JSON.stringify(schema, null, 2)}\n`;
  const target = file(`schemas/${name}.schema.json`);
  if (process.argv.includes("--write-schemas")) await writeFile(target, encoded);
  else if ((await readFile(target, "utf8")) !== encoded)
    throw new Error(`Stale ${name} schema. Run pnpm schemas:write.`);
}
for (const path of ["skills", "templates", "schemas", "README.md", "README.zh-CN.md", "LICENSE"]) {
  await mkdir(file("packages/cli"), { recursive: true });
  await cp(file(path), file(`packages/cli/${path}`), { recursive: true });
}

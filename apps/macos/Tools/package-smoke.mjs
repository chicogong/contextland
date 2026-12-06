import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { testBridge } from "./smoke-rpc.mjs";

const bundle = resolve(process.argv[2] || "apps/macos/dist/ContextLand.app");
const size = Number(process.argv[3] || 1000);
assert(Number.isInteger(size) && size >= 2 && size <= 100000);
const temp = await mkdtemp(join(tmpdir(), "contextland-package-"));
const resources = join(bundle, "Contents/Resources");
const metrics = { files: size };
const boot = () => testBridge(bundle, temp);
async function timed(key, operation) {
  const began = performance.now();
  const result = await operation();
  metrics[key] = Math.round((performance.now() - began) * 10) / 10;
  return result;
}
let rpc = boot();
try {
  assert.deepEqual(await rpc.call("library"), []);
  const sample = await rpc.call("add", { path: join(resources, "Demo") });
  const pdf = await rpc.call("list", { sid: sample, kind: "pdf", query: "现场校对记录" });
  assert.equal(pdf.total, 1);
  const preview = await rpc.call("detail", { id: pdf.rows[0].id });
  assert.match(preview.body, /1\.38/);
  assert((await readFile(preview.file)).subarray(0, 5).equals(Buffer.from("%PDF-")));
  const notes = await rpc.call("list", { sid: sample, kind: "record" });
  const record = await rpc.call("detail", { id: notes.rows[0].id });
  assert.equal(record.meta.key, "rec_north_pier");
  const original = await rpc.call("locate", { id: record.links[0].id, original: true });
  assert.equal(basename(original), "现场摘记.txt");
  assert.match(await readFile(original, "utf8"), /独立读数/);
  const source = join(temp, "虚构压测");
  await mkdir(source);
  for (let from = 0; from < size; from += 64) {
    await Promise.all(
      Array.from({ length: Math.min(64, size - from) }, (_, index) => {
        const i = from + index;
        return writeFile(
          join(source, `sample-${String(i).padStart(6, "0")}.md`),
          `# 观测 ${i}\n\n虚构观测记载。${i === size - 1 ? "灯塔罕见词" : "普通"}\n`,
        );
      }),
    );
  }
  const sid = await timed("initialIndexMs", () => rpc.call("add", { path: source }));
  assert.equal((await rpc.call("list", { sid })).total, size);
  const inventory = await timed("firstFacetsMs", () => rpc.call("facets", { sid }));
  assert(inventory.kinds.some((item) => item.count === size));
  for (const [metric, method] of [
    ["repeatFacetsMedianMs", "facets"],
    ["firstPageMedianMs", "list"],
  ]) {
    const samples = [];
    for (let i = 0; i < 21; i++) {
      const start = performance.now();
      const page = await rpc.call(method, { sid });
      samples.push(performance.now() - start);
      if (method === "facets") assert.deepEqual(page.kinds, inventory.kinds);
      else assert.equal(page.total, size);
    }
    metrics[metric] = Number(samples.sort((a, b) => a - b)[10].toFixed(3));
  }
  for (const [key, q] of [
    ["oneCharMs", "塔"],
    ["twoCharMs", "灯塔"],
    ["trigramMs", "塔罕见词"],
  ]) {
    const result = await timed(key, () => rpc.call("list", { sid, query: q }));
    assert.equal(result.total, 1);
  }
  const unchanged = await timed("metadataRescanMs", () => rpc.call("refresh", { sid }));
  assert.equal(unchanged.reused, size);
  assert.equal(unchanged.modified, 0);
  await writeFile(join(source, "sample-000000.md"), "# 改写\n单条复核");
  const diff = await timed("oneChangedRescanMs", () => rpc.call("refresh", { sid }));
  assert.equal(diff.reused, size - 1);
  assert.equal(diff.modified, 1);
  const id = (await rpc.call("list", { sid, query: "单条复核" })).rows[0].id;
  await rpc.call("tags", { id, tags: ["验收标签"] });
  await rpc.close();
  const before = performance.now();
  rpc = boot();
  const cached = await rpc.call("list", { sid, tag: "验收标签" });
  metrics.cachedBootAndQueryMs = Math.round((performance.now() - before) * 10) / 10;
  assert.equal(cached.total, 1);
  await rename(source, join(temp, "离线"));
  assert((await rpc.call("refresh", { sid })).error);
  assert.equal((await rpc.call("list", { sid })).total, size);
  console.log(JSON.stringify({ passed: true, ...metrics }, null, 2));
} finally {
  await rpc.close();
  await rm(temp, { recursive: true, force: true });
}

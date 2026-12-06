import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline";

const bundle = resolve(process.argv[2] || "apps/macos/dist/ContextLand.app");
const size = Number(process.argv[3] || 1000);
assert(Number.isInteger(size) && size >= 2 && size <= 100000);
const temp = await mkdtemp(join(tmpdir(), "contextland-package-"));
const state = join(temp, "library");
const helper = join(bundle, "Contents/Helpers");
const resources = join(bundle, "Contents/Resources");
const metrics = { files: size };
function boot() {
  const child = spawn(
    join(helper, "node"),
    [
      "--disable-warning=ExperimentalWarning",
      join(resources, "browser.cjs"),
      state,
      join(helper, "pdf-text"),
    ],
    {
      cwd: temp,
      env: {
        PATH: "/usr/bin:/bin",
        HOME: temp,
        CONTEXTLAND_HOME: join(temp, "registry"),
        LANG: "en_US.UTF-8",
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const pending = new Map();
  let next = 0;
  const closed = once(child, "close");
  createInterface({ input: child.stdout }).on("line", (line) => {
    const r = JSON.parse(line);
    if (!("id" in r)) return;
    const waiter = pending.get(r.id);
    if (waiter) {
      pending.delete(r.id);
      clearTimeout(waiter.timer);
      if (r.error) waiter.reject(Error(r.error.message));
      else waiter.resolve(r.result);
    }
  });
  child.on("close", (code) => {
    for (const w of pending.values()) {
      clearTimeout(w.timer);
      w.reject(Error(`Worker exited: ${code}`));
    }
    pending.clear();
  });
  return {
    call(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++next;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(Error(`Timed out: ${method}`));
        }, 180000);
        pending.set(id, { resolve, reject, timer });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    },
    async close() {
      child.stdin.end();
      const [code] = await closed;
      assert.equal(code, 0);
    },
  };
}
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

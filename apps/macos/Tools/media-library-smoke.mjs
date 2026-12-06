import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { testBridge } from "./smoke-rpc.mjs";

const bundle = resolve(process.argv[2] || "apps/macos/dist/ContextLand.app");
const temp = await realpath(await mkdtemp(join(tmpdir(), "contextland-mixed-library-")));
const source = join(temp, "媒体归档");
const extensions = ["mov", "wav", "zip", "png", "md"];
let rpc;
try {
  await mkdir(source);
  for (let directory = 0; directory < 100; directory++) {
    const folder = join(source, `归档-${String(directory).padStart(3, "0")}`);
    await mkdir(folder);
    for (let start = 0; start < 1000; start += 50) {
      await Promise.all(
        Array.from({ length: 50 }, (_, index) => {
          const number = start + index;
          const ext = extensions[number % extensions.length];
          const name = `样本-${String(number).padStart(4, "0")}.${ext}`;
          return writeFile(join(folder, name), ext === "md" ? "# 虚构资料\n\n保留原件位置。" : "");
        }),
      );
    }
  }
  const movie = join(source, "归档-000", "样本-0000.mov");
  const file = await open(movie, "r+");
  try {
    await file.truncate(12 * 1024 ** 3);
  } finally {
    await file.close();
  }
  const before = await stat(movie);
  rpc = testBridge(bundle, temp);
  const start = performance.now();
  const sid = await rpc.call("add", { path: source, area: "personal" });
  const indexSeconds = (performance.now() - start) / 1000;
  const load = performance.now();
  const page = await rpc.call("list", { sid });
  const firstPageMs = performance.now() - load;
  assert.equal(page.total, 100000);
  assert.equal(page.rows.length, 80);
  const { kinds, folders } = await rpc.call("facets", { sid });
  assert.deepEqual(Object.fromEntries(kinds.map(({ kind, count }) => [kind, count])), {
    archive: 20000,
    audio: 20000,
    image: 20000,
    markdown: 20000,
    video: 20000,
  });
  assert.equal(folders.length, 100);
  const { rows } = await rpc.call("list", { sid, folder: "归档-000", query: "样本-0000.mov" });
  assert.equal(rows.length, 1);
  const detail = await rpc.call("detail", { id: rows[0].id });
  assert.equal(detail.body, "");
  assert.equal(detail.file, null);
  assert.equal(detail.item.bytes, before.size);
  const after = await stat(movie);
  assert.equal(after.blocks, before.blocks);
  assert.equal(after.mtimeMs, before.mtimeMs);
  console.log(JSON.stringify({ files: page.total, kinds, indexSeconds, firstPageMs }, null, 2));
} finally {
  try {
    if (rpc) await rpc.close();
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

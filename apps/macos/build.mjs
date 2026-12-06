import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rolldown } from "rolldown";

const here = dirname(fileURLToPath(import.meta.url)),
  repo = resolve(here, "../..");
const target = resolve(process.argv[2] || join(here, "dist"));
if (process.platform !== "darwin") throw Error("Build on macOS with the Swift command line tools.");
const node = await realpath(process.execPath);
const license = process.env.CONTEXTLAND_NODE_LICENSE || resolve(dirname(node), "../LICENSE");
await access(license, constants.R_OK);
const rclonePath =
  process.env.CONTEXTLAND_RCLONE ||
  execFileSync("/usr/bin/which", ["rclone"], { encoding: "utf8" }).trim();
const rclone = await realpath(rclonePath);
if (!execFileSync(rclone, ["version"], { encoding: "utf8" }).startsWith("rclone v1.75.2\n"))
  throw Error("Use rclone v1.75.2 for this build.");
const arch = process.arch === "x64" ? "x86_64" : process.arch;
const appName = "ContextLand.app";
await mkdir(target, { recursive: true });
const existing = await readdir(target);
if (existing.includes(appName))
  throw Error("Output already contains ContextLand.app. Select an empty build directory.");
const stage = await mkdtemp(join(target, ".mac-build-"));
const app = join(stage, appName),
  contents = join(app, "Contents"),
  res = join(contents, "Resources"),
  helpers = join(contents, "Helpers");
const run = (cmd, args) => execFileSync(cmd, args, { cwd: repo, stdio: "inherit" });
const compiler = (files, output, flags = []) =>
  run("xcrun", [
    "swiftc",
    "-swift-version",
    "5",
    "-target",
    `${arch}-apple-macos14.0`,
    "-O",
    ...flags,
    ...files,
    "-o",
    output,
  ]);
async function notices() {
  const seen = new Set();
  async function collect(name, from) {
    const require = createRequire(from);
    let path = dirname(require.resolve(name));
    while (true) {
      try {
        const pkg = JSON.parse(await readFile(join(path, "package.json"), "utf8"));
        if (pkg.name === name) break;
      } catch {}
      const parent = dirname(path);
      if (path === parent) throw Error(`Unable to locate ${name}`);
      path = parent;
    }
    const pkg = JSON.parse(await readFile(join(path, "package.json"), "utf8"));
    const key = `${name}-${pkg.version}`;
    if (seen.has(key)) return;
    seen.add(key);
    const file = (await readdir(path)).find((f) => /^(license|licence|copying)(\.|$)/i.test(f));
    if (!file) throw Error(`Missing license for ${key}`);
    await cp(join(path, file), join(res, "Licenses", `${key}.txt`));
    for (const dep of Object.keys(pkg.dependencies || {}))
      await collect(dep, join(path, "package.json"));
  }
  await mkdir(join(res, "Licenses"));
  for (const name of ["zod", "yaml", "proper-lockfile"])
    await collect(name, join(repo, "packages/core/package.json"));
  await cp(license, join(res, "Licenses", "Node.txt"));
  await cp(join(repo, "LICENSE"), join(res, "Licenses", "ContextLand.txt"));
}
try {
  for (const directory of [res, helpers, join(contents, "MacOS")])
    await mkdir(directory, { recursive: true });
  await cp(join(here, "Info.plist"), join(contents, "Info.plist"));
  const bundle = await rolldown({
    input: join(here, "bridge/main.ts"),
    platform: "node",
    resolve: { conditionNames: ["node", "import", "default"] },
  });
  await bundle.write({ file: join(res, "browser.cjs"), format: "cjs" });
  await bundle.close();
  await cp(node, join(helpers, "node"));
  await cp(rclone, join(helpers, "rclone"));
  compiler([join(here, "Tools", "DriveHost.swift")], join(helpers, "contextland-drive-key"));
  await notices();
  await cp(join(here, "Tools/licenses/Rclone.txt"), join(res, "Licenses/Rclone.txt"));
  compiler([join(here, "Tools", "PDFText.swift")], join(helpers, "pdf-text"));
  compiler([join(here, "Tools", "Artwork.swift")], join(stage, "artwork"));
  const demo = join(res, "Demo");
  await cp(join(here, "Demo"), demo, { recursive: true });
  await mkdir(join(demo, "sources"), { recursive: true });
  const original = await readFile(join(demo, "storage", "手稿", "现场摘记.txt"));
  const manifest = {
    schema_version: 1,
    id: "src_field_log",
    type: "file",
    filename: "现场摘记.txt",
    media_type: "text/plain",
    storage: "default",
    mode: "reference",
    object_key: "手稿/现场摘记.txt",
    sha256: createHash("sha256").update(original).digest("hex"),
    bytes: original.length,
    created_at: "2026-06-03",
    sensitivity: "internal",
  };
  await writeFile(join(demo, "sources", "现场摘记.yaml"), `${JSON.stringify(manifest, null, 2)}\n`);
  run(join(stage, "artwork"), [join(demo, "手册", "潮位观测表.pdf")]);
  for (const [rel, day] of Object.entries({
    "records/北堤观测点.md": "2026-06-08",
    "手册/潮位观测表.pdf": "2026-06-07",
    "手册/采样约定.md": "2026-06-05",
    "手册/雨天记录.md": "2026-06-04",
    "班次交接.txt": "2026-06-09",
    "sources/现场摘记.yaml": "2026-06-03",
  })) {
    const timestamp = new Date(`${day}T04:00:00Z`);
    await utimes(join(demo, rel), timestamp, timestamp);
  }
  const iconset = join(stage, "ContextLand.iconset");
  await mkdir(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const pixels = String(size * scale);
      const file = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      run("sips", [
        "-z",
        pixels,
        pixels,
        join(repo, "assets/contextland.png"),
        "--out",
        join(iconset, file),
      ]);
    }
  }
  run("iconutil", [
    "-c",
    "icns",
    join(stage, "ContextLand.iconset"),
    "-o",
    join(res, "ContextLand.icns"),
  ]);
  const swiftFiles = (await readdir(join(here, "Sources")))
    .filter((f) => f.endsWith(".swift"))
    .sort()
    .map((f) => join(here, "Sources", f));
  compiler(swiftFiles, join(contents, "MacOS", "ContextLand"), [
    "-parse-as-library",
    "-module-name",
    "ContextLand",
  ]);
  for (const file of [
    join(helpers, "node"),
    join(helpers, "rclone"),
    join(helpers, "contextland-drive-key"),
    join(helpers, "pdf-text"),
    app,
  ])
    run("codesign", ["--force", "--sign", "-", "--timestamp=none", file]);
  run("codesign", ["--verify", "--deep", "--strict", app]);
  await rename(app, join(target, basename(app)));
  console.log(join(target, appName));
} finally {
  await rm(stage, { recursive: true, force: true });
}

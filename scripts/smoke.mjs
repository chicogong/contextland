import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const tmp = await mkdtemp(join(tmpdir(), "contextland-installed-"));
const prefix = join(tmp, "consumer");
const manifest = JSON.parse(await readFile(join(root, "packages/cli/package.json"), "utf8"));
const env = {
  ...process.env,
  CONTEXTLAND_HOME: join(tmp, "registration"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: join(tmp, "test.gitconfig"),
  GIT_AUTHOR_NAME: "Test Reader",
  GIT_AUTHOR_EMAIL: "reader@example.invalid",
  GIT_COMMITTER_NAME: "Test Reader",
  GIT_COMMITTER_EMAIL: "reader@example.invalid",
};
delete env.CONTEXTLAND_WORKSPACE;
const registry = "https://registry.npmjs.org/";
function run(bin, args, cwd = tmp) {
  return execFileSync(bin, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 180000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
function npmPath() {
  const candidates = [
    process.env.CONTEXTLAND_NPM_CLI,
    join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
    join(dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js"),
  ];
  for (const part of (process.env.PATH || "").split(delimiter)) {
    const npm = join(part, "npm");
    if (existsSync(npm)) candidates.push(realpathSync(npm));
  }
  const cli = candidates.find((p) => p && existsSync(p) && /npm-cli\.js$/.test(p));
  if (!cli) throw new Error("Install npm or set CONTEXTLAND_NPM_CLI to npm-cli.js.");
  return cli;
}
const npm = (args, cwd) => run(process.execPath, [npmPath(), ...args], cwd);
const call = (args) =>
  JSON.parse(npm(["exec", "--offline", "--", "contextland", ...args, "--json"], prefix));
try {
  await mkdir(prefix);
  await writeFile(join(prefix, "package.json"), '{"name":"isolated-consumer","private":true}');
  const provided = process.argv[2];
  let spec;
  if (provided?.startsWith("contextland@")) {
    assert.equal(provided, `contextland@${manifest.version}`);
    spec = provided;
  } else {
    if (provided) spec = resolve(provided);
    else {
      const packResult = JSON.parse(
        npm(
          ["pack", "--ignore-scripts", "--json", "--pack-destination", tmp],
          join(root, "packages/cli"),
        ),
      );
      const [packed] = Object.values(packResult);
      spec = join(tmp, packed.filename);
    }
    const files = run("tar", ["-tzf", spec])
      .split(/\r?\n/)
      .filter((f) => !f.endsWith("/"))
      .map((f) => f.replace(/^package\//, ""));
    const required = [
      "README.md",
      "README.zh-CN.md",
      "LICENSE",
      "bin/contextland.js",
      "package.json",
      "skills/contextland/SKILL.md",
      "skills/contextland/references/workflow.md",
      ...["personal", "family", "team"].map((k) => `templates/${k}.json`),
      ...["entity", "record", "source", "workspace"].map((k) => `schemas/${k}.schema.json`),
    ];
    for (const name of required) assert.ok(files.includes(name), `Missing ${name}`);
    for (const name of files)
      assert.ok(
        required.includes(name) || /^dist\/(?:core|cli)\/src\/[a-z-]+\.js$/.test(name),
        `Unexpected packed file: ${name}`,
      );
    console.log(`Inspected ${files.length} packed files.`);
  }
  npm(
    ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--registry", registry, spec],
    prefix,
  );
  assert.equal(
    npm(["exec", "--offline", "--", "contextland", "--version"], prefix),
    manifest.version,
  );
  const workspace = join(tmp, "knowledge");
  env.CONTEXTLAND_WORKSPACE = workspace;
  call(["init", "--name", "Fictional Lark"]);
  delete env.CONTEXTLAND_WORKSPACE;
  const op = (...args) => call(["--workspace", workspace, ...args]);
  const original = join(tmp, "fictional.txt");
  await writeFile(original, "合成资料：云雀在午后完成试听。\n");
  const draft = op("ingest", original, "--dry-run");
  assert.equal(existsSync(join(workspace, draft.paths[0])), false);
  const note = op("ingest", original, "--summary", "云雀在午后完成试听。");
  assert.equal(op("ingest", original).duplicate, true);
  assert.equal(op("search", "试听")[0].id, note.record);
  const read = op("get", note.record);
  op("record", "update", note.record, "--if-match", read.revision, "--body", "第二次试听时确认。");
  assert.equal(op("source", "locate", note.source).sha256, note.sha256);
  assert.equal(op("validate").valid, true);
  assert.match(op("diff").patch, /第二次/);
  op("commit", "-m", "Review fictional recording", "contextland.yaml", ".gitignore", ...note.paths);
  assert.equal(op("history").length, 1);
  assert.equal(op("sync").applied, false);
  for (const agent of ["codex", "claude"]) {
    const dest = join(tmp, agent, "skills");
    assert.equal(call(["skill", "install", "--agent", agent, "--dest", dest]).installed, true);
    assert.equal(call(["skill", "install", "--agent", agent, "--dest", dest]).identical, true);
  }
  const installedBin = join(prefix, "node_modules/contextland/bin/contextland.js");
  const agentCall = (agent, args) =>
    JSON.parse(
      run(
        process.execPath,
        [installedBin, "--workspace", workspace, "--json", ...args],
        join(tmp, agent),
      ),
    );
  const decision = agentCall("codex", [
    "record",
    "add",
    "--title",
    "Synthetic handoff",
    "--source",
    note.source,
    "--body",
    "Verified by source.",
  ]);
  const recalled = agentCall("claude", ["search", "Synthetic handoff"])[0];
  assert.equal(recalled.id, decision.id);
  assert.equal(recalled.sources[0].id, note.source);
  assert.equal(call(["workspace", "list"])[0].name, "Fictional Lark");
  console.log(
    `Installed ${manifest.name}@${manifest.version}; verified CLI, original bytes, Chinese search, revision update, Git and both skill installs.`,
  );
} finally {
  await rm(tmp, { recursive: true, force: true });
}

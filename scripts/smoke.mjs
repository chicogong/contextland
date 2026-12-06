import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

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
      for (const guide of ["README.md", "README.zh-CN.md"]) {
        const markdown = run("tar", ["-xOzf", spec, `package/${guide}`]);
        assert.doesNotMatch(markdown, /\]\(\.\//, `Repository-relative link in packed ${guide}`);
      }
    }
    const files = run("tar", ["-tzf", spec])
      .split(/\r?\n/)
      .filter((f) => !f.endsWith("/"))
      .map((f) => f.replace(/^package\//, ""));
    assert.deepEqual(files.sort(), [...manifest.files, "package.json"].sort());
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
  const cli = (...args) => JSON.parse(run(process.execPath, [installedBin, "--json", ...args]));
  const fail = (...args) => {
    const result = spawnSync(process.execPath, [installedBin, "--json", ...args], {
      cwd: tmp,
      env,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, "");
    return JSON.parse(result.stderr).error;
  };
  assert.match(run(process.execPath, [installedBin, "--help"]), /skill/);
  assert.match(run(process.execPath, [installedBin, "record", "update", "--help"]), /--if-match/);
  assert.match(fail("search", "query", "--wrong-option"), /unknown option/);
  assert.equal(cli("doctor").workspace, null);
  assert.equal(op("doctor").valid, true);
  assert.match(fail("--workspace", workspace, "search", "试听", "--limit", "0"), /limit/);
  assert.match(fail("--workspace", workspace, "history", "--limit", "101"), /limit/);
  assert.match(
    fail(
      "--workspace",
      workspace,
      "record",
      "update",
      note.record,
      "--if-match",
      read.revision,
      "--body",
      "stale",
    ),
    /changed/,
  );
  const entity = op("entity", "add", "云雀", "--type", "project", "--sensitivity", "internal");
  const shared = op(
    "record",
    "add",
    "--title",
    "归档",
    "--source",
    note.source,
    "--entity",
    entity.id,
    "--tag",
    "访谈",
    "录音",
    "--type",
    "decision",
  );
  assert.deepEqual(op("get", shared.id).meta.tags, ["访谈", "录音"]);
  assert.equal(op("get", entity.id).meta.name, "云雀");
  assert.match(fail("--workspace", workspace, "source", "locate", shared.id), /Source ID/);
  const relocated = join(tmp, "BYOS");
  await cp(op("storage", "show").storage, relocated, { recursive: true });
  assert.equal(op("storage", "set", relocated).verified, true);
  const refPath = join(relocated, "音频.txt");
  await writeFile(refPath, "同时导入的虚构原件。");
  const direct = op(
    "ingest",
    refPath,
    "--mode",
    "reference",
    "--title",
    "引用模式",
    "--sensitivity",
    "internal",
  );
  assert.equal(
    op("source", "locate", direct.source).path,
    join(op("storage", "show").storage, "音频.txt"),
  );
  const concurrent = await Promise.all(
    Array.from({ length: 2 }, () =>
      promisify(execFile)(
        process.execPath,
        [installedBin, "--workspace", workspace, "ingest", refPath, "--json"],
        { cwd: tmp, env, encoding: "utf8" },
      ),
    ),
  );
  const results = concurrent.map((r) => JSON.parse(r.stdout));
  assert.equal(results[0].source, results[1].source);
  assert.deepEqual(results.map((r) => r.duplicate).sort(), [false, true]);
  assert.equal(op("storage", "orphans").dry_run, true);
  const interrupted = join(tmp, "interrupted.txt");
  await writeFile(interrupted, "Fictional record after a process interruption.");
  const recovery = op("ingest", interrupted, "--dry-run");
  const fault = join(tmp, "interrupt-after-source.cjs");
  await writeFile(
    fault,
    `const fs = require("node:fs/promises");
const link = fs.link;
fs.link = async (from, to) => {
  await link(from, to);
  if (require("node:path").basename(to) === ${JSON.stringify(`${recovery.source}.yaml`)}) process.kill(process.pid, "SIGKILL");
};
require("node:module").syncBuiltinESMExports();
`,
  );
  const stopped = spawnSync(
    process.execPath,
    ["--require", fault, installedBin, "--workspace", workspace, "ingest", interrupted],
    { cwd: tmp, env },
  );
  assert.notEqual(stopped.status, 0);
  assert.equal(existsSync(join(workspace, recovery.paths[0])), true);
  assert.equal(existsSync(join(workspace, recovery.paths[1])), false);
  assert.equal(
    (await readFile(join(relocated, recovery.object_key))).equals(await readFile(interrupted)),
    true,
  );
  const staleLock = join(workspace, ".contextland", "write.lock");
  if (existsSync(staleLock)) {
    const past = new Date(Date.now() - 60_000);
    await utimes(staleLock, past, past);
  }
  assert.equal(op("ingest", interrupted).record, recovery.record);
  assert.equal(op("validate").valid, true);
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
  await writeFile(join(tmp, "claude", "skills", "contextland", "SKILL.md"), "User's local skill\n");
  assert.match(
    fail("skill", "install", "--agent", "claude", "--dest", join(tmp, "claude", "skills")),
    /different skill/,
  );
  assert.equal(
    await readFile(join(tmp, "claude", "skills", "contextland", "SKILL.md"), "utf8"),
    "User's local skill\n",
  );
  npm(["uninstall", "--ignore-scripts", "--no-fund", "--no-audit", "contextland"], prefix);
  assert.equal(existsSync(installedBin), false);
  assert.match(await readFile(join(workspace, note.paths[1]), "utf8"), /第二次试听/);
  assert.equal(
    (await readFile(join(relocated, note.object_key))).equals(await readFile(original)),
    true,
  );
  console.log(
    `Installed ${manifest.name}@${manifest.version}; verified CLI, original bytes, Chinese search, revision update, Git and both skill installs.`,
  );
} finally {
  await rm(tmp, { recursive: true, force: true });
}

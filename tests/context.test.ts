import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { get, search, validate } from "../packages/core/src/catalog.js";
import { git } from "../packages/core/src/git-process.js";
import {
  addEntity,
  addRecord,
  ingest,
  orphans,
  setStorage,
  updateRecord,
} from "../packages/core/src/knowledge.js";
import { LocalStorageAdapter } from "../packages/core/src/storage.js";
import { commit, diff, history, sync } from "../packages/core/src/versioning.js";
import {
  initSpace,
  listWorkspaces,
  openSpace,
  type Space,
} from "../packages/core/src/workspace.js";

const assets = fileURLToPath(new URL("../", import.meta.url));
let temp: string, space: Space, input: string;
const originalHome = process.env.CONTEXTLAND_HOME;
function author(root: string) {
  git(root, ["config", "user.name", "Test Author"]);
  git(root, ["config", "user.email", "writer@example.invalid"]);
  git(root, ["config", "commit.gpgsign", "false"]);
}
beforeEach(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "contextland-test-")));
  process.env.CONTEXTLAND_HOME = join(temp, "registry");
  const root = join(temp, "workspace");
  await initSpace(root, "personal", assets, "Fictional Research");
  author(root);
  space = await openSpace(root);
  input = join(temp, "报告.txt");
  await writeFile(input, "虚构的云雀项目原件\n");
});
afterEach(async () => {
  if (originalHome === undefined) delete process.env.CONTEXTLAND_HOME;
  else process.env.CONTEXTLAND_HOME = originalHome;
  await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
});
const archive = () => ingest(space, input, { mode: "cas", summary: "确认云雀项目支持双声道。" });
const first = (...paths: string[]) =>
  commit(space, [".gitignore", "contextland.yaml", ...paths], "Initial knowledge");
async function origin() {
  const bare = join(temp, "origin.git");
  git(temp, ["init", "--bare", "-b", "main", bare]);
  git(space.root, ["remote", "add", "origin", bare]);
  return bare;
}
describe("workspace and knowledge", () => {
  it("registers and reopens idempotently with template-specific defaults", async () => {
    const again = await initSpace(space.root, "family", assets);
    expect(again.created).toBe(false);
    expect(again.workspace).toEqual(space.config);
    const team = await initSpace(join(temp, "team"), "team", assets);
    const family = await initSpace(join(temp, "family"), "family", assets);
    expect(team.workspace.default_sensitivity).toBe("internal");
    expect(family.workspace.default_sensitivity).toBe("private");
    expect(await listWorkspaces()).toHaveLength(3);
  });
  it("attaches existing Git, preserves ignores and isolates nested repositories", async () => {
    const other = join(temp, "old");
    await mkdir(other);
    git(other, ["init", "-b", "main"]);
    await writeFile(join(other, ".gitignore"), "existing-rule\n");
    await writeFile(join(other, "旧笔记.md"), "# 旧笔记\n双声道档案");
    await initSpace(other, "personal", assets);
    expect(await readFile(join(other, ".gitignore"), "utf8")).toContain("existing-rule\n");
    const prior = await openSpace(other);
    expect((await search(prior, "档"))[0].id).toBe("md:旧笔记.md");
    await mkdir(join(other, "nested"));
    git(join(other, "nested"), ["init", "-b", "main"]);
    await writeFile(join(other, "nested", "secret.md"), "另一空间");
    expect(await search(prior, "另一空间")).toEqual([]);
    await expect(initSpace(join(other, "child"), "personal", assets)).rejects.toThrow(
      /repository root/,
    );
  });
  it("previews import without modifying storage or Git and deduplicates real imports", async () => {
    const before = git(space.root, ["status", "--porcelain"]);
    const planned = await ingest(space, input, { mode: "cas", dryRun: true });
    expect(await readdir(space.store)).toEqual([]);
    expect(await readdir(join(space.root, "sources"))).toEqual([]);
    expect(git(space.root, ["status", "--porcelain"])).toBe(before);
    const result = await archive();
    expect(planned.record).toBe(result.record);
    expect((await archive()).duplicate).toBe(true);
    expect(await readFile(join(space.store, result.object_key))).toEqual(await readFile(input));
    expect(await readdir(join(space.store, "objects", "sha256"))).toEqual([result.sha256]);
    expect((await search(space, "声道"))[0]).toMatchObject({
      id: result.record,
      workspace: space.config.id,
      sources: [{ id: result.source }],
    });
    expect((await validate(space)).sources).toBe(1);
  });
  it("retains edits and recovers the Source-only and object-only import states", async () => {
    const result = await archive();
    await rm(join(space.root, result.paths[1]));
    expect((await archive()).duplicate).toBe(false);
    await rm(join(space.root, result.paths[0]));
    await rm(join(space.root, result.paths[1]));
    expect((await archive()).record).toBe(result.record);
    const record = await get(space, result.record);
    await updateRecord(space, record.id, record.revision, { body: "edited evidence" });
    await archive();
    expect(await get(space, record.id)).toMatchObject({ body: "edited evidence" });
  });
  it("rejects stale edits from a second writer and preserves provenance", async () => {
    const result = await archive();
    const existing = await get(space, result.record);
    const subject = await addEntity(space, "Lark", "project");
    const outcomes = await Promise.allSettled([
      updateRecord(space, existing.id, existing.revision, { body: "one", entities: [subject.id] }),
      updateRecord(space, existing.id, existing.revision, { body: "two", entities: [subject.id] }),
    ]);
    expect(outcomes.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const current = await get(space, existing.id);
    expect(current).toMatchObject({ meta: { sources: [result.source], entities: [subject.id] } });
    await expect(
      updateRecord(space, existing.id, current.revision, { sources: ["src_missing"] }),
    ).rejects.toThrow(/Missing source/);
  });
  it("recovers a stale workspace lock after a writer was interrupted", async () => {
    const lock = join(space.root, ".contextland", "write.lock");
    await mkdir(lock);
    const old = new Date(Date.now() - 60_000);
    await utimes(lock, old, old);
    expect((await archive()).duplicate).toBe(false);
    expect((await validate(space)).records).toBe(1);
  });
  it("rejects versioned machine-local storage settings before using them", async () => {
    const reserved = ".contextland/local.json";
    await writeFile(join(space.root, reserved), JSON.stringify({ storage: temp }));
    git(space.root, ["add", "-f", "--", reserved]);
    await expect(openSpace(space.root)).rejects.toThrow(/outside the Git index/);
    await expect(initSpace(space.root, "team", assets)).rejects.toThrow(/outside the Git index/);
  });
  it("serializes two agents importing identical bytes", async () => {
    const imports = await Promise.all([archive(), archive()]);
    expect(imports[0].record).toBe(imports[1].record);
    expect(imports.filter((x) => x.duplicate)).toHaveLength(1);
  });
  it("verifies a migrated store before switching and detects altered originals", async () => {
    const result = await archive();
    const next = join(temp, "Local Drive", "originals");
    await mkdir(next, { recursive: true });
    await expect(setStorage(space, next)).rejects.toThrow(/Missing original/);
    expect((await openSpace(space.root)).store).toBe(space.store);
    await cp(space.store, next, { recursive: true });
    await setStorage(space, next);
    const migrated = await openSpace(space.root);
    expect((await validate(migrated)).valid).toBe(true);
    expect(migrated.store).toBe(next);
    await writeFile(join(next, result.object_key), "different");
    await expect(validate(migrated)).rejects.toThrow(/integrity/);
    await expect(ingest(migrated, input, { mode: "cas" })).rejects.toThrow(/integrity/);
  });
  it("references pre-existing folder trees, detects edits and excludes outside files", async () => {
    const original = join(space.store, "研究", "六月.txt");
    await mkdir(dirname(original));
    await cp(input, original);
    const result = await ingest(space, original, { mode: "reference" });
    expect(result.object_key).toBe("研究/六月.txt");
    expect(await readdir(space.store)).toEqual(["研究"]);
    await expect(ingest(space, input, { mode: "reference" })).rejects.toThrow(/inside/);
    await writeFile(original, "modified");
    await expect(validate(space)).rejects.toThrow(/integrity/);
  });
  it("rejects traversing Source keys and nested storage mappings", async () => {
    const item = await archive();
    const source = join(space.root, item.paths[0]);
    const content = await readFile(source, "utf8");
    await writeFile(source, content.replace(item.object_key, "../outside"));
    await expect(validate(space)).rejects.toThrow(/relative path/);
    await expect(setStorage(space, join(space.root, "records"))).rejects.toThrow(/separate/);
  });
  it("rejects two different originals at the same reference path before adding metadata", async () => {
    const original = join(space.store, "六月.txt");
    await cp(input, original);
    const previous = await ingest(space, original, { mode: "reference" });
    await writeFile(original, "第二次试飞");
    for (const dryRun of [true, false])
      await expect(ingest(space, original, { mode: "reference", dryRun })).rejects.toThrow(
        /Conflicting originals/,
      );
    expect(await readdir(join(space.root, "sources"))).toHaveLength(1);
    expect(await readdir(join(space.root, "records"))).toHaveLength(1);
    const next = join(space.store, "六月修订.txt");
    await cp(original, next);
    await cp(input, original);
    const updated = await ingest(space, next, { mode: "reference" });
    expect(updated.source).not.toBe(previous.source);
    expect((await validate(space)).sources).toBe(2);
  });
  it("blocks a storage symlink and a symlinked knowledge directory", async () => {
    await symlink(
      temp,
      join(space.store, "objects"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await expect(archive()).rejects.toThrow(/link/i);
    await rm(join(space.store, "objects"));
    await rm(join(space.root, "sources"), { recursive: true });
    await symlink(
      temp,
      join(space.root, "sources"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await expect(archive()).rejects.toThrow(/link/i);
  });
  it("keeps CAS objects referenced by earlier Git history out of orphan candidates", {
    timeout: 30_000,
  }, async () => {
    const item = await archive();
    await first(...item.paths);
    await Promise.all(item.paths.map((p) => rm(join(space.root, p))));
    await commit(space, item.paths, "Remove current references");
    const extra = "a".repeat(64);
    await writeFile(join(space.store, "objects", "sha256", extra), "fixture");
    const interrupted = ".incoming-11111111-1111-4111-8111-111111111111";
    await writeFile(join(space.store, "objects", "sha256", interrupted), "partial fictional copy");
    expect(await orphans(space)).toEqual({
      dry_run: true,
      unreferenced: [`objects/sha256/${extra}`],
      retained_by_history: [item.object_key],
      temporary_files: [`objects/sha256/${interrupted}`],
    });
    const target = join(temp, "empty-migration");
    await mkdir(target);
    await expect(setStorage(space, target)).rejects.toThrow(/Missing original/);
    await cp(space.store, target, { recursive: true });
    expect((await setStorage(space, target)).verified).toBe(true);
  });
  it("reports an offline empty store consistently and recovers after its mountpoint changes", async () => {
    const a = join(temp, "disk"),
      b = join(temp, "replacement");
    await mkdir(a);
    await setStorage(space, a);
    await rename(a, b);
    const offline = await openSpace(space.root);
    await expect(validate(offline)).rejects.toThrow(/offline/);
    await expect(orphans(offline)).rejects.toThrow(/offline/);
    await expect(ingest(offline, input, { mode: "cas", dryRun: true })).rejects.toThrow(/offline/);
    expect(await readdir(temp)).not.toContain("disk");
    await writeFile(a, "unrelated file in former location");
    await expect(ingest(offline, input, { mode: "cas" })).rejects.toThrow(/offline/);
    expect(await setStorage(await openSpace(space.root), b)).toMatchObject({ verified: true });
    expect((await validate(await openSpace(space.root))).valid).toBe(true);
    expect(await readFile(a, "utf8")).toBe("unrelated file in former location");
  });
  it("checks existing CAS bytes on dry-run and restores a missing object on retry", async () => {
    const existing = await archive(),
      path = join(space.store, existing.object_key);
    await writeFile(path, "different bytes");
    await expect(ingest(space, input, { mode: "cas", dryRun: true })).rejects.toThrow(/integrity/);
    await rm(path);
    expect(await ingest(space, input, { mode: "cas", dryRun: true })).toMatchObject({
      duplicate: true,
      object_action: "restore",
    });
    expect(await readdir(dirname(path))).toEqual([]);
    await archive();
    const item = await get(space, existing.source);
    if (item.kind !== "source") throw new Error("fixture");
    const adapter = new LocalStorageAdapter(space.store);
    expect(await adapter.stat(item.meta)).toMatchObject({ sha256: existing.sha256 });
    const bytes: Buffer[] = [];
    for await (const part of await adapter.get(item.meta)) bytes.push(part);
    expect(Buffer.concat(bytes)).toEqual(await readFile(input));
  });
  it("preserves rule-delimited prose and independent frontmatter in Chinese search", async () => {
    const folder = join(space.root, "往期");
    await mkdir(folder);
    await writeFile(join(folder, "旧稿.md"), "---\n云雀在午后试飞\n---\n后半段");
    await writeFile(join(folder, "方言.markdown"), "---\ntitle: 南岸\ntags: [方言]\n---\n# 野外");
    expect(await search(space, "午")).toMatchObject([{ path: "往期/旧稿.md" }]);
    expect(await search(space, "方言")).toMatchObject([{ title: "南岸" }]);
    expect(await get(space, "md:往期/旧稿.md")).toMatchObject({
      body: expect.stringContaining("试飞"),
    });
  });
  it.skipIf(process.platform === "win32")(
    "ignores unrelated filesystem names in an adopted Git repository",
    async () => {
      await writeFile(join(space.root, "local?.bin"), "not knowledge");
      await mkdir(join(space.root, "draft?"));
      await writeFile(join(space.root, "draft?", "copy.bin"), "not knowledge");
      await writeFile(join(space.root, "档案.md"), "# 云雀");
      expect(await search(space, "云")).toHaveLength(1);
      expect((await diff(space)).patch).toContain("云雀");
      await first("档案.md");
      expect(git(space.root, ["ls-files"])).not.toContain(".bin");
    },
  );
  it("checks oversized summaries before writing any originals or manifests", async () => {
    const summary = "a".repeat(4 * 1024 * 1024);
    for (const dryRun of [true, false])
      await expect(ingest(space, input, { mode: "cas", dryRun, summary })).rejects.toThrow(/4 MiB/);
    expect(await readdir(space.store)).toEqual([]);
    expect(await readdir(join(space.root, "sources"))).toEqual([]);
  });
});
describe("review and collaboration", { timeout: 60000 }, () => {
  it("shows opposing staged and working edits and keeps significant Markdown whitespace", async () => {
    const file = join(space.root, "note.md");
    await writeFile(file, "field notes  \n\nfinal  ");
    const draft = (await diff(space)).patch;
    expect(draft).toContain("+field notes  \n+\n+final  \n\\ No newline");
    await first("note.md");
    await writeFile(file, "staged decision\n");
    git(space.root, ["add", "note.md"]);
    await writeFile(file, "field notes  \n\nfinal  ");
    const review = await diff(space);
    expect(review.patch).toContain("Staged changes");
    expect(review.patch).toContain("+staged decision");
    expect(review.patch).toContain("Working tree changes");
    expect(review.patch).toContain("-staged decision");
  });
  it("preserves an ignored local file that would be overwritten by an incoming addition", async () => {
    const bare = await origin();
    await first();
    await sync(space, true, false);
    const peer = join(temp, "collaborator");
    git(temp, ["clone", bare, peer]);
    author(peer);
    await writeFile(join(peer, "proposal.md"), "peer proposal");
    git(peer, ["add", "proposal.md"]);
    git(peer, ["commit", "-m", "Peer proposal"]);
    git(peer, ["push", "origin", "main"]);
    await writeFile(join(space.root, ".git", "info", "exclude"), "proposal.md\n");
    await writeFile(join(space.root, "proposal.md"), "independent draft");
    await expect(sync(space, true, false)).rejects.toThrow(/already exists/);
    expect(await readFile(join(space.root, "proposal.md"), "utf8")).toBe("independent draft");
  });
  it("halts during an unresolved native Git merge and leaves the index intact", async () => {
    const file = join(space.root, "note.md");
    await writeFile(file, "first\n");
    await first("note.md");
    git(space.root, ["switch", "-c", "other"]);
    await writeFile(file, "other revision\n");
    await commit(space, ["note.md"], "Other edit");
    git(space.root, ["switch", "main"]);
    await writeFile(file, "main revision\n");
    await commit(space, ["note.md"], "Main edit");
    expect(() => git(space.root, ["merge", "other"])).toThrow();
    const stages = git(space.root, ["ls-files", "-u"]);
    expect(stages).not.toBe("");
    await expect(commit(space, ["note.md"], "Do not resolve")).rejects.toThrow(
      /operation in progress/,
    );
    await expect(sync(space, true, false)).rejects.toThrow(/operation in progress/);
    expect(git(space.root, ["ls-files", "-u"])).toBe(stages);
  });
  async function hook(name: string, script: string) {
    const dir = join(space.root, ".git", "hooks");
    await mkdir(dir, { recursive: true });
    const path = join(dir, name);
    await writeFile(path, `#!/bin/sh\n${script}\n`);
    await chmod(path, 0o755);
  }
  it("commits the validated bytes and leaves a concurrent editor's new version pending", async () => {
    await writeFile(join(space.root, "field.md"), "reviewed fictional note\n");
    await hook("pre-commit", "echo 'new editor draft' > field.md");
    await hook("commit-msg", "echo 'Reviewed by local hook' >> \"$1\"");
    await first("field.md");
    expect(git(space.root, ["show", "HEAD:field.md"])).toBe("reviewed fictional note\n");
    expect(await readFile(join(space.root, "field.md"), "utf8")).toMatch(/new editor draft/);
    expect(git(space.root, ["diff", "--cached", "--name-only"])).toBe("");
    expect(git(space.root, ["log", "-1", "--format=%B"])).toMatch(/Reviewed by local hook/);
  });
  it("respects hook rejection and Git index contention without changing HEAD or unrelated staging", async () => {
    await first();
    await writeFile(join(space.root, "new.md"), "fictional note\n");
    await writeFile(join(space.root, "other.txt"), "held staged work");
    git(space.root, ["add", "other.txt"]);
    const base = git(space.root, ["rev-parse", "HEAD"]),
      staged = git(space.root, ["write-tree"]);
    await hook("pre-commit", "exit 1");
    await expect(commit(space, ["new.md"], "Checked")).rejects.toThrow(/Git hook/);
    await rm(join(space.root, ".git", "hooks", "pre-commit"));
    const indexLock = join(space.root, ".git", "index.lock");
    await writeFile(indexLock, "other Git operation");
    await expect(commit(space, ["new.md"], "Checked")).rejects.toThrow(/locked/);
    expect(await readFile(indexLock, "utf8")).toBe("other Git operation");
    await rm(indexLock);
    expect(git(space.root, ["rev-parse", "HEAD"])).toBe(base);
    expect(git(space.root, ["write-tree"])).toBe(staged);
  });
  it("retains the exact staged snapshot in a linked Git worktree", async () => {
    await first();
    const path = join(temp, "linked");
    git(space.root, ["worktree", "add", "-b", "field-notes", path]);
    const other = await openSpace(path);
    await writeFile(join(path, "unrelated.txt"), "user staging");
    git(path, ["add", "unrelated.txt"]);
    const note = await addRecord(other, { title: "Linked branch" });
    await commit(other, [note.path], "Linked review");
    expect(git(path, ["diff", "--cached", "--name-only"]).trim()).toBe("unrelated.txt");
    expect(git(space.root, ["ls-tree", "--name-only", "HEAD"])).not.toContain("records");
  });
  it("withholds assignment-shaped fixture text from added and removed diff lines", async () => {
    const path = join(space.root, "notes.md");
    await writeFile(path, `PASSWORD=${"x".repeat(12)}\n`);
    await expect(diff(space)).rejects.toThrow(/credential/);
    git(space.root, ["add", "notes.md"]);
    git(space.root, ["commit", "-m", "Synthetic fixture"]);
    await writeFile(path, "ordinary content\n");
    await expect(diff(space)).rejects.toThrow(/credential/);
  });
  it("can share a pre-existing Markdown-only history after explicit classification review", async () => {
    const old = join(temp, "legacy"),
      bare = await origin();
    await mkdir(old);
    git(old, ["init", "-b", "main"]);
    author(old);
    await writeFile(join(old, "legacy.md"), "# Old field note");
    git(old, ["add", "legacy.md"]);
    git(old, ["commit", "-m", "Earlier notes"]);
    await initSpace(old, "team", assets);
    const attached = await openSpace(old);
    await commit(attached, ["contextland.yaml", ".gitignore"], "Attach workspace");
    git(old, ["remote", "add", "origin", bare]);
    await expect(sync(attached, true, false)).rejects.toThrow(/outgoing history/);
    expect(await sync(attached, true, true)).toMatchObject({ direction: "upload" });
  });
  it("checks intermediate incoming history, even when the remote tip has clean text", async () => {
    const bare = await origin();
    await first();
    await sync(space, true, false);
    const before = git(space.root, ["rev-parse", "HEAD"]),
      peer = join(temp, "peer");
    git(temp, ["clone", bare, peer]);
    author(peer);
    await writeFile(join(peer, "sample.bin"), "fictional sample");
    git(peer, ["add", "sample.bin"]);
    git(peer, ["commit", "-m", "Add sample"]);
    git(peer, ["rm", "sample.bin"]);
    git(peer, ["commit", "-m", "Remove sample"]);
    git(peer, ["push", "origin", "main"]);
    await expect(sync(space, true, false)).rejects.toThrow(/Unsupported path/);
    expect(git(space.root, ["rev-parse", "HEAD"])).toBe(before);
  });
  it("redacts URL authentication from offline previews and rejects multiple push destinations", async () => {
    const bare = await origin();
    await first();
    git(space.root, [
      "remote",
      "set-url",
      "origin",
      "https://reader:fixture@example.invalid/field/lark.git?private=fictional",
    ]);
    expect(await sync(space, false, false)).toMatchObject({
      destinations: ["https://example.invalid/field/lark.git"],
    });
    git(space.root, ["remote", "set-url", "origin", bare]);
    git(space.root, ["remote", "set-url", "--add", "--push", "origin", bare]);
    git(space.root, ["remote", "set-url", "--add", "--push", "origin", join(temp, "second")]);
    await expect(sync(space, true, false)).rejects.toThrow(/one unchanged/);
    expect(git(bare, ["branch", "--list"])).toBe("");
  });
  it("rejects malformed UTF-8 in manually versioned Markdown", async () => {
    await origin();
    await first();
    await writeFile(join(space.root, "note.md"), Buffer.from([0xc3, 0x28]));
    git(space.root, ["add", "note.md"]);
    git(space.root, ["commit", "-m", "Synthetic encoding"]);
    await rm(join(space.root, "note.md"));
    git(space.root, ["add", "-u"]);
    git(space.root, ["commit", "-m", "Remove note"]);
    await expect(sync(space, true, true)).rejects.toThrow(/UTF-8/);
  });
  it("previews untracked knowledge and commits only reviewed paths, leaving unrelated staging intact", async () => {
    const item = await archive();
    await writeFile(join(space.root, "other.txt"), "independent edit");
    git(space.root, ["add", "other.txt"]);
    expect((await diff(space)).patch).toContain("确认云雀");
    await expect(first(item.paths[1])).rejects.toThrow(/Missing source/);
    await first(...item.paths);
    expect(git(space.root, ["diff", "--cached", "--name-only"]).trim()).toBe("other.txt");
    expect(git(space.root, ["ls-tree", "-r", "--name-only", "HEAD"])).not.toMatch(
      /other\.txt|storage\/|\.contextland\//,
    );
    expect((await history(space, 20))[0].message).toBe("Initial knowledge");
  });
  it("preserves a separately staged version of a selected path", async () => {
    const item = await archive();
    await first(...item.paths);
    const path = join(space.root, item.paths[1]);
    const before = await readFile(path, "utf8");
    await writeFile(path, `${before}\nstaged`);
    git(space.root, ["add", item.paths[1]]);
    await writeFile(path, `${before}\nworking copy`);
    await expect(commit(space, [item.paths[1]], "Do not disturb")).rejects.toThrow(/staged/);
    expect(git(space.root, ["show", `:${item.paths[1]}`])).toMatch(/staged$/);
  });
  it("stops on secrets and duplicate IDs without altering the index", async () => {
    await first();
    await expect(
      addRecord(space, { title: "Private key", body: "-----BEGIN " + "PRIVATE KEY-----" }),
    ).rejects.toThrow(/credential/);
    const note = await addRecord(space, { title: "Fictional" });
    await cp(join(space.root, note.path), join(space.root, "other.md"));
    await expect(validate(space)).rejects.toThrow(/Duplicate/);
    expect(git(space.root, ["diff", "--cached", "--name-only"])).toBe("");
  });
  it("reviews outgoing history including private notes removed from HEAD", async () => {
    const bare = await origin();
    const note = await addRecord(space, { title: "local detail" });
    await first(note.path);
    await rm(join(space.root, note.path));
    await commit(space, [note.path], "Withdraw at tip");
    expect((await sync(space, false, false)).applied).toBe(false);
    await expect(sync(space, true, false)).rejects.toThrow(/outgoing history/);
    expect(git(bare, ["branch", "--list"])).toBe("");
    expect(await sync(space, true, true)).toMatchObject({ direction: "upload" });
    expect(await sync(space, true, false)).toMatchObject({ direction: "up-to-date" });
  });
  it("fast-forwards a collaborator, pushes a feature branch and stops on divergence", async () => {
    const bare = await origin();
    await first();
    await sync(space, true, false);
    const peer = join(temp, "peer");
    git(temp, ["clone", bare, peer]);
    author(peer);
    const other = await openSpace(peer);
    const note = await addRecord(other, { title: "Peer decision", sensitivity: "internal" });
    await commit(other, [note.path], "Peer update");
    await sync(other, true, false);
    expect(await sync(space, true, false)).toMatchObject({ direction: "download" });
    expect(await get(space, note.id)).toMatchObject({ meta: { title: "Peer decision" } });
    git(peer, ["switch", "-c", "review/lark"]);
    const draft = await addRecord(other, { title: "Branch proposal", sensitivity: "public" });
    await commit(other, [draft.path], "Proposal");
    await sync(other, true, false);
    expect(git(bare, ["rev-parse", "refs/heads/review/lark"]).trim()).toBe(
      git(peer, ["rev-parse", "HEAD"]).trim(),
    );
    git(peer, ["switch", "main"]);
    const one = await addRecord(other, { title: "Peer branch", sensitivity: "public" });
    await commit(other, [one.path], "Peer ahead");
    await sync(other, true, false);
    const two = await addRecord(space, { title: "Local branch", sensitivity: "public" });
    await commit(space, [two.path], "Local ahead");
    const before = git(space.root, ["rev-parse", "HEAD"]);
    await expect(sync(space, true, false)).rejects.toThrow(/diverged/);
    expect(git(space.root, ["rev-parse", "HEAD"])).toBe(before);
  });
  it("requires clean state and rejects raw attachments in manually created outgoing history", async () => {
    await origin();
    await first();
    await writeFile(join(space.root, "raw.bin"), Buffer.from([0, 1, 2]));
    await expect(sync(space, true, true)).rejects.toThrow(/pending/);
    git(space.root, ["add", "raw.bin"]);
    git(space.root, ["commit", "-m", "Manual Git entry"]);
    await expect(sync(space, true, true)).rejects.toThrow(/Unsupported path/);
  });
});

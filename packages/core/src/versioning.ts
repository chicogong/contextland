import { randomUUID } from "node:crypto";
import { realpath, rm } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { type Entry, integrity, kindOf, parseEntry, references, validate } from "./catalog.js";
import { info, inside, locked, readText, secretCheck, textLimit } from "./files.js";
import { git, gitAsync, gitResult, head } from "./git-process.js";
import { parseAs, workspaceSchema, yaml } from "./model.js";
import { openSpace, type Space } from "./workspace.js";

async function repository(space: Space) {
  const root = git(space.root, ["rev-parse", "--show-toplevel"]).trim();
  if ((await realpath(root)) !== space.root) throw new Error("Workspace and Git roots must match.");
}
async function checkState(space: Space) {
  await repository(space);
  for (const marker of [
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-merge",
    "rebase-apply",
    "sequencer",
    "BISECT_START",
  ]) {
    const path = git(space.root, ["rev-parse", "--git-path", marker]).trim();
    if (await info(isAbsolute(path) ? path : resolve(space.root, path)))
      throw new Error("Git operation in progress. Resolve it before continuing.");
  }
  if (git(space.root, ["ls-files", "-u"])) throw new Error("Resolve Git conflicts first.");
}
function changes(space: Space) {
  return git(space.root, [
    "status",
    "--porcelain=v1",
    "--no-renames",
    "-z",
    "--untracked-files=all",
  ])
    .split("\0")
    .filter(Boolean)
    .map((row) => ({ status: row.slice(0, 2), path: row.slice(3) }));
}
export async function diff(space: Space) {
  await repository(space);
  const rows = changes(space).filter((row) => kindOf(row.path));
  const patches = [];
  const base = head(space.root);
  for (const row of rows) {
    const path = await inside(space.root, row.path);
    if (row.status === "??") {
      const text = await readText(path);
      patches.push(
        "--- /dev/null\n+++ b/" +
          row.path +
          "\n" +
          text
            .trimEnd()
            .split("\n")
            .map((line) => `+${line}`)
            .join("\n") +
          "\n",
      );
    } else {
      const flags = ["diff", "--no-ext-diff", "--no-textconv"];
      if (!base) patches.push(git(space.root, [...flags, "--cached", "--", row.path]));
      patches.push(git(space.root, [...flags, ...(base ? [base] : []), "--", row.path]));
    }
  }
  const patch = patches.join("");
  secretCheck(patch);
  return { changes: rows, patch };
}
async function tree(space: Space, ref: string, remote: boolean, allowSensitive = true) {
  const entries: Entry[] = [];
  let marker = false;
  const files = git(space.root, ["ls-tree", "-r", "-l", "-z", ref]).split("\0").filter(Boolean);
  for (const item of files) {
    const split = item.indexOf("\t");
    const [mode, type, oid, size] = item.slice(0, split).trim().split(/\s+/);
    const path = item.slice(split + 1);
    const kind = kindOf(path);
    if (!kind && !remote) continue;
    if (!kind || mode !== "100644" || type !== "blob" || Number(size) > textLimit)
      throw new Error(`Unsupported path, mode or size in Git snapshot: ${path}`);
    const content = await gitAsync(space.root, ["cat-file", "blob", oid]);
    if (content.includes("\0")) throw new Error(`Expected UTF-8 knowledge text: ${path}`);
    secretCheck(content);
    if (path === "contextland.yaml") {
      const manifest = parseAs(workspaceSchema, yaml(content), path);
      if (manifest.id !== space.config.id)
        throw new Error("Workspace identity differs between Git snapshots.");
      marker = true;
    } else {
      const entry = parseEntry(path, content);
      if (entry) {
        if (
          remote &&
          !allowSensitive &&
          (entry.kind === "markdown" || ["private", "restricted"].includes(entry.meta.sensitivity))
        )
          throw new Error(
            "Private, restricted or unclassified knowledge in outgoing history. Review before using --allow-sensitive.",
          );
        entries.push(entry);
      }
    }
  }
  if (!marker) throw new Error("The Git snapshot must include contextland.yaml.");
  references(entries);
  return entries;
}
export async function commit(space: Space, paths: string[], message: string) {
  if (!paths.length || !message.trim())
    throw new Error("Specify the exact knowledge paths and a commit message.");
  secretCheck(message);
  return locked(space.root, async () => {
    await checkState(space);
    const list = [...new Set(paths)];
    const current = head(space.root);
    const rows = changes(space);
    const newPaths: string[] = [];
    for (const path of list) {
      if (!kindOf(path)) throw new Error(`Expected an explicit knowledge file: ${path}`);
      const status = rows.find((row) => row.path === path)?.status;
      if (!status) throw new Error(`Path has no pending changes: ${path}`);
      if (status !== "??" && status[0] !== " ")
        throw new Error(`Selected path already has staged changes: ${path}`);
      if (status === "??") newPaths.push(path);
      await inside(space.root, path);
    }
    const scratch = await inside(space.root, `.contextland/index-${randomUUID()}`);
    try {
      git(space.root, current ? ["read-tree", current] : ["read-tree", "--empty"], scratch);
      git(space.root, ["add", "--", ...list], scratch);
      const snapshot = git(space.root, ["write-tree"], scratch).trim();
      await integrity(await tree(space, snapshot, false), space.store);
    } finally {
      await rm(scratch, { force: true });
    }
    if (head(space.root) !== current) throw new Error("Branch changed during review. Retry.");
    if (newPaths.length) git(space.root, ["add", "--intent-to-add", "--", ...newPaths]);
    try {
      await gitAsync(space.root, ["commit", "--only", "-m", message, "--", ...list]);
    } catch (error) {
      // Remove only the intent entries we introduced. Preserve any subsequently staged contents.
      for (const path of newPaths)
        if (
          head(space.root) === current &&
          gitResult(space.root, ["diff", "--cached", "--quiet", "--", path]).ok
        )
          gitResult(space.root, ["rm", "--cached", "--ignore-unmatch", "--", path]);
      throw error;
    }
    return { commit: head(space.root), paths: list };
  });
}
export async function history(space: Space, limit: number) {
  await repository(space);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new Error("History limit must be 1–100.");
  if (!head(space.root)) return [];
  return git(space.root, ["log", "-n", String(limit), "-z", "--format=%H%x00%aI%x00%s"])
    .split("\0")
    .reduce<{ commit: string; date: string; message: string }[]>((rows, val, i, all) => {
      if (val && i % 3 === 0) rows.push({ commit: val, date: all[i + 1], message: all[i + 2] });
      return rows;
    }, []);
}
function ancestor(root: string, older: string, newer: string) {
  const res = gitResult(root, ["merge-base", "--is-ancestor", older, newer]);
  if (res.status !== 0 && res.status !== 1) throw new Error("Cannot determine Git ancestry.");
  return res.ok;
}
export async function sync(space: Space, apply: boolean, allowSensitive: boolean) {
  await repository(space);
  const branch = gitResult(space.root, ["symbolic-ref", "--short", "HEAD"]).out.trim();
  if (!branch || !gitResult(space.root, ["check-ref-format", "--branch", branch]).ok)
    throw new Error("Select a local branch first.");
  const remotes = git(space.root, ["remote"]).trim().split("\n");
  const preview = {
    branch,
    remote: remotes.includes("origin") ? "origin" : null,
    clean: changes(space).length === 0,
    storage: "local-folder; provider handles transfer",
  };
  if (!apply) return { applied: false, ...preview };
  return locked(space.root, async () => {
    await checkState(space);
    const local = head(space.root);
    if (!local || changes(space).length)
      throw new Error("Commit or resolve pending changes before sync.");
    if (!preview.remote) throw new Error("Configure the intended Git origin first.");
    if (git(space.root, ["rev-parse", "--is-shallow-repository"]).trim() === "true")
      throw new Error("Full Git history is required for sync.");
    if (
      git(space.root, ["remote", "get-url", "--all", "origin"]).trim() !==
      git(space.root, ["remote", "get-url", "--push", "--all", "origin"]).trim()
    )
      throw new Error("Origin fetch and push destinations differ.");
    await validate(space);
    const dest = `refs/heads/${branch}`;
    const advertised = (
      await gitAsync(space.root, ["ls-remote", "--heads", "origin", dest])
    ).trim();
    let remote: string | undefined;
    if (advertised) {
      await gitAsync(space.root, ["fetch", "--no-tags", "--no-recurse-submodules", "origin", dest]);
      remote = git(space.root, ["rev-parse", "FETCH_HEAD"]).trim();
      if (!ancestor(space.root, local, remote) && !ancestor(space.root, remote, local))
        throw new Error("Branches diverged. Review and reconcile with Git before syncing.");
    }
    if (remote && remote !== local && ancestor(space.root, local, remote)) {
      // Git can overwrite ignored files on checkout. Stop if an incoming path collides with one.
      for (const path of git(space.root, [
        "diff",
        "--name-only",
        "--diff-filter=A",
        "-z",
        local,
        remote,
      ])
        .split("\0")
        .filter(Boolean)) {
        if (await info(await inside(space.root, path)))
          throw new Error(`Incoming path already exists locally: ${path}`);
      }
      await integrity(await tree(space, remote, true), space.store);
      if (head(space.root) !== local || changes(space).length)
        throw new Error("Local state changed during sync.");
      await gitAsync(space.root, ["merge", "--ff-only", "--no-overwrite-ignore", remote]);
      return { applied: true, direction: "download", branch, commit: head(space.root) };
    }
    if (remote === local) return { applied: true, direction: "up-to-date", branch, commit: local };
    // Inspect every outgoing snapshot, including information removed in a later commit.
    const revisions = git(space.root, ["rev-list", remote ? `${remote}..${local}` : local])
      .trim()
      .split("\n");
    for (const rev of revisions) {
      secretCheck(git(space.root, ["show", "-s", "--format=%B", rev]));
      await tree(space, rev, true, allowSensitive);
    }
    if (head(space.root) !== local || changes(space).length)
      throw new Error("Local state changed during sync.");
    await integrity(
      await tree(space, local, true, allowSensitive),
      (await openSpace(space.root)).store,
    );
    await gitAsync(space.root, [
      "push",
      "--no-follow-tags",
      "--recurse-submodules=no",
      "origin",
      `${local}:${dest}`,
    ]);
    return { applied: true, direction: "upload", branch, commit: local };
  });
}

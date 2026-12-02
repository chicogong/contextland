import { createReadStream } from "node:fs";
import { copyFile, open, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hasCode, info, readText, secretCheck } from "./files.js";
import { git, gitAsync, gitResult, head } from "./git-process.js";

export function currentBranch(root: string) {
  return gitResult(root, ["symbolic-ref", "-q", "HEAD"]).out.trim();
}

// Commit a tree already checked by the caller. Hooks see the candidate index, as in
// a native Git partial commit. An edit to the working file stays pending for review.
export async function recordTree(
  root: string,
  dir: string,
  selection: string,
  tree: string,
  parent: string | null,
  branch: string,
  paths: string[],
  message: string,
) {
  const messageFile = join(dir, "message");
  await writeFile(messageFile, `${message.trim()}\n`, { flag: "wx", mode: 0o600 });
  for (const args of [
    ["pre-commit"],
    ["prepare-commit-msg", "--", messageFile, "message"],
    ["commit-msg", "--", messageFile],
  ])
    await gitAsync(root, ["hook", "run", "--ignore-missing", ...args], selection);
  if (git(root, ["write-tree"], selection).trim() !== tree)
    throw new Error("A Git hook changed the selected snapshot. Review its changes and retry.");
  const reviewedMessage = await readText(messageFile);
  if (!reviewedMessage.trim()) throw new Error("Specify a nonempty commit message.");
  secretCheck(reviewedMessage);
  const sign =
    gitResult(root, ["config", "--type=bool", "--get", "commit.gpgsign"]).out.trim() === "true";
  const oid = (
    await gitAsync(root, [
      "commit-tree",
      tree,
      ...(parent ? ["-p", parent] : []),
      ...(sign ? ["-S"] : []),
      "-F",
      messageFile,
    ])
  ).trim();
  const index = git(root, ["rev-parse", "--path-format=absolute", "--git-path", "index"]).trim();
  const lockPath = `${index}.lock`;
  const lock = await open(lockPath, "wx", 0o600).catch((error) => {
    if (hasCode(error, "EEXIST"))
      throw new Error("Git index is locked. Wait for the current Git operation.");
    throw error;
  });
  let advanced = false;
  try {
    try {
      if (currentBranch(root) !== branch || head(root) !== parent)
        throw new Error("Branch changed during review. Retry.");
      if (
        !gitResult(root, [
          "diff",
          "--cached",
          "--quiet",
          "--ita-visible-in-index",
          ...(parent ? [parent] : []),
          "--",
          ...paths,
        ]).ok
      )
        throw new Error("Selected paths changed in the Git index. Review staging and retry.");
      const next = join(dir, "preserved-index");
      if (await info(index)) await copyFile(index, next);
      else git(root, ["read-tree", "--empty"], next);
      git(root, ["reset", "-q", tree, "--", ...paths], next);
      for await (const chunk of createReadStream(next)) await lock.writeFile(chunk);
      await lock.sync();
    } finally {
      await lock.close();
    }
    git(root, [
      "update-ref",
      "-m",
      `commit: ${reviewedMessage.split("\n")[0]}`,
      "HEAD",
      oid,
      parent || "0".repeat(oid.length),
    ]);
    advanced = true;
    await rename(lockPath, index).catch(() => {
      throw new Error(
        "Commit recorded; its prepared index remains in index.lock. Check Git status before further writes.",
      );
    });
  } finally {
    // Once the ref advances, the prepared index is recovery data. A successful
    // rename releases Git's lock; another process can immediately acquire it.
    if (!advanced) await rm(lockPath, { force: true });
  }
  // Native Git treats post-commit as a notification after recording succeeds.
  await gitAsync(root, ["hook", "run", "--ignore-missing", "post-commit"]).catch(() => undefined);
  return oid;
}

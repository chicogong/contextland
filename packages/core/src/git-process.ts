import { spawnSync } from "node:child_process";
export function gitResult(root: string, args: string[], index?: string) {
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_LITERAL_PATHSPECS: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
  };
  for (const key of [
    "GIT_DIR",
    "GIT_COMMON_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_NAMESPACE",
  ])
    delete (env as NodeJS.ProcessEnv)[key];
  if (index) (env as NodeJS.ProcessEnv).GIT_INDEX_FILE = index;
  const result = spawnSync(
    "git",
    ["-c", "color.ui=false", "-c", "core.quotepath=false", "-C", root, ...args],
    { env, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, windowsHide: true },
  );
  if (result.error)
    throw new Error(
      "Could not run Git (" +
        ((result.error as NodeJS.ErrnoException).code || "system error") +
        ").",
    );
  return { ok: result.status === 0, status: result.status, out: result.stdout || "" };
}
export function git(root: string, args: string[], index?: string) {
  const result = gitResult(root, args, index);
  if (!result.ok)
    throw new Error(
      `Git ${args[0]} failed. Check repository state, Git identity and remote access.`,
    );
  return result.out;
}
export function head(root: string) {
  return gitResult(root, ["rev-parse", "--verify", "HEAD"]).out.trim() || null;
}

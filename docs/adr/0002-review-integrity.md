# 005 · Reviewed Git objects and storage recovery / Git 快照与存储恢复

Accepted in 0.1.1. The workspace format remains v1.

## Git

The CLI builds a candidate index from the current HEAD and the named working files. It validates the tree and its source links, runs the repository’s commit hooks, and records that exact tree with Git. If a hook stages further changes, another writer stages a selected file, or the branch moves, the operation stops. Diff shows staged and working edits separately and preserves Markdown line endings and trailing spaces. A change left in the working file remains visible in the next diff. Under Git’s index lock, the CLI prepares an index containing the existing unrelated staging and the selected snapshot. Updating HEAD uses the previous object ID as a precondition. Git signing uses the repository’s `commit.gpgsign` setting.

A process killed while Git’s index is locked can leave an `index.lock`. Check that the writer has exited. Use `git status`, `git log -1`, and `git diff --cached` to inspect the worktree and its staging. Keep a copy of both index files before recovery. If HEAD already advanced, the prepared index can be inspected using `GIT_INDEX_FILE` and contains the preserved staging. The CLI never clears another writer’s Git lock.

同步预览显示经过脱敏处理的目标。实际同步要求唯一且一致的获取与推送地址。合入前检查本次接收的历史，上传前检查本次推送的历史。接入前的普通 Markdown 提交可以保留，上传未分类的笔记需要显式授权。接收检查在 fetch 之后、更新分支之前进行。

## Original files

An externally mapped folder must be online for storage verification, including a dry run with no existing sources. A fresh clone can inspect metadata before its default `storage/` exists. Import retries can restore a missing CAS object from verified input. Rebinding checks current sources plus immutable CAS originals reachable through local Git refs. Two current Sources at one relative path must agree on the hash and size. To keep a revised reference, copy the revision to a separate path, restore the earlier bytes and import the revision. The provider is responsible for historical versions of files edited in place.

原目录离线或被其他文件占用时，可以直接把工作区映射到完整的新目录。只读盘点会列出中断复制遗留的临时文件。CLI 和本地适配器均不提供原件删除操作。工作区锁协调使用 ContextLand 的写入者，外部编辑器和同步客户端仍有各自的写入时序。

## Release contents

The public npm package lists individual files. The clean-install test compares the archive’s full file list to the manifest, invokes the installed executable in separate processes, then reads the original and Markdown after removal. JSON Schema draft 2020-12 documents are also checked with an independent validator.

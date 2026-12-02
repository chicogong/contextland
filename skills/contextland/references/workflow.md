# Working across devices and agents

The CLI reads ordinary Markdown, YAML and a machine-local original-files mapping. The same workspace path and record IDs work in Codex and Claude Code. An agent can use the installed binary or `npx contextland@0.1.0`.

Personal, family and team templates share an engine. Anyone with repository access can inspect its history. Keep different audiences in separate repositories. A plain Markdown note with no classification is treated as private during upload.

On another device, clone the knowledge repository, make the originals available locally, then use `storage set "<folder>"` and `validate`. For a reference-mode source, preserve its relative path. For a CAS source, preserve the `objects/sha256` tree. The sync provider manages file transfer itself.

Use `sync` for an offline preview. When the user authorizes the configured origin and the current branch, `sync --apply` accepts fast-forwards and rejects diverged histories. Inspect both sides in Git before reconciling divergence. Only use `--allow-sensitive` when the requested sharing includes the affected private history. A Git deletion can remain in commits, clones and storage backups. `storage orphans` is read-only.

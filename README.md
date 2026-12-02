<p align="center"><img src="https://raw.githubusercontent.com/chicogong/contextland/main/assets/land.svg" width="72" height="75" alt="ContextLand land layers"></p>

# ContextLand

Keep knowledge in Markdown, review it in Git and keep original files in storage you control. Codex and Claude Code can use the same records, source IDs and portable skill.

[简体中文](https://github.com/chicogong/contextland/blob/main/README.zh-CN.md) · [File format](https://github.com/chicogong/contextland/blob/main/docs/specification.md) · [Architecture and decisions](https://github.com/chicogong/contextland/blob/main/docs/architecture.md)

## Start a workspace

Install Node.js 24 or newer and Git. The example uses a fictional project and local storage. Configure your usual Git author identity before committing.

```sh
npx contextland init ./research --template personal
cd research
npx contextland record add --title "Field recorder" --body "Project Lark uses 48 kHz audio."
npx contextland search "48 kHz"
npx contextland diff
```

For a permanent executable, run `npm install -g contextland`. The remaining examples use that executable. With no directory argument, `contextland init` creates `~/ContextLand`. To attach an existing knowledge repository, run `contextland init .` at its root. Existing Markdown is searchable, including Chinese paths and one-character queries.

## Import, verify and review

```sh
contextland ingest ../benchmark.pdf --dry-run
contextland ingest ../benchmark.pdf --summary "The 48 kHz recording passed the listening review." --json
contextland validate
contextland search "listening" --json
contextland diff
```

Ingest returns the Source ID, Record ID, SHA-256 and the two new paths. The summary is supplied by you or your agent. Binary contents stay in original-file storage. Reimporting identical bytes preserves the first note and any edits. For a new workspace, commit the workspace manifest, ignore rules and the specific knowledge files you reviewed. Replace the example IDs with the paths from your import.

```sh
contextland commit -m "Archive listening review" contextland.yaml .gitignore sources/src_ID.yaml records/rec_ID.md
contextland history
contextland get rec_ID --json
contextland source locate src_ID
```

Use the `revision` returned by `get` when editing. A second writer gets a conflict if the file changed in the meantime. `record add` and `record update` take `--source`, `--entity`, `--tag` and `--sensitivity`.

```sh
contextland record update rec_ID --if-match REVISION --body "Revised conclusion with the original evidence."
contextland entity add "Project Lark" --type project
```

## Use a local folder, NAS or Google Drive

The default original-files directory is `storage/`. For a new workspace, choose an existing directory with `contextland storage set "/path/to/originals"`. If you already have sources, copy the existing originals to that directory first. The command verifies every referenced file before switching. Each machine keeps its own mapping.

- Managed import writes one copy per digest under `objects/sha256/`.
- `contextland ingest "/path/to/originals/Reports/june.pdf" --mode reference` keeps the file at its existing relative path. Editing its bytes is detectable.
- For Google Drive for desktop, select an available offline folder inside the local Drive mount as the original-files directory. Keep the Git workspace outside that mount. Your installed provider transfers files. Wait for originals to arrive on the second device, then run `storage set` and `validate` there.
- `storage orphans` inventories unreferenced objects and objects retained by Git history. It only reports them.

## Agents and Git collaboration

```sh
contextland skill install --agent codex
contextland skill install --agent claude
contextland workspace list --json
contextland --workspace ./research doctor --json
```

The installers use `~/.agents/skills` and `~/.claude/skills` respectively. Use `--dest <skills-directory>` for a project or another compatible agent. Give both agents access to the intended workspace. Ask one to record a decision and the other to recall it with the Record and Source IDs.

`sync` previews the current branch and configured `origin` offline. After reviewing the destination and contents, run `sync --apply` to synchronize the same branch name. A clean worktree and fast-forward history are required. Private, restricted or unclassified knowledge in any outgoing commit needs explicit `--allow-sensitive`. Teammates can push a feature branch and use their host's pull request review. Keep audiences with different access rights in separate repositories.

Run `contextland --help` or `contextland <command> --help` for options. All data commands accept `--json`. Errors return a nonzero status. Source and integration guides are in [CONTRIBUTING](https://github.com/chicogong/contextland/blob/main/CONTRIBUTING.md) and [SECURITY](https://github.com/chicogong/contextland/blob/main/SECURITY.md).

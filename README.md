<p align="center"><img src="https://raw.githubusercontent.com/chicogong/contextland/main/assets/contextland.png" width="92" height="92" alt="ContextLand"></p>

<h1 align="center">ContextLand</h1>
<p align="center">A Mac library for your own files and the evidence you share with a personal agent.</p>

<p align="center">
  <a href="https://github.com/chicogong/contextland/actions/workflows/ci.yml"><img src="https://github.com/chicogong/contextland/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/chicogong/contextland/releases/tag/mac-v0.3.0"><img src="https://img.shields.io/badge/macOS-0.3.0-316BB5" alt="Mac 0.3.0"></a>
  <a href="https://www.npmjs.com/package/contextland"><img src="https://img.shields.io/npm/v/contextland?label=npm" alt="npm"></a>
  <a href="https://github.com/chicogong/contextland/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-596573" alt="Apache 2.0"></a>
</p>

[Download for Apple silicon](https://github.com/chicogong/contextland/releases/download/mac-v0.3.0/ContextLand-Mac-0.3.0-arm64.zip) · [Mac guide](./apps/macos/README.en.md) · [Mac screenshot gallery](./docs/screenshots.md) · [CLI on npm](https://www.npmjs.com/package/contextland) · [简体中文](./README.zh-CN.md)

Your footage might live on an external drive, family documents in Google Drive and project decisions in Git. Home brings these sources together across Personal, Family, Work and Learning. Read or preview a cloud file on demand, then choose the conclusion and evidence to put in Markdown. You decide which records belong in Git.

![The native Mac home shows source areas, types of agent records and recently updated files](./docs/images/library-home.png)

## Hand off a decision from Google Drive

At a fictional tide station, the incoming shift needs to know which reference level to use. Its Google Doc says to use the north embankment reference and to check twice. These two screenshots follow that document through the native Mac app. The interface is in Simplified Chinese.

1. Choose **连接 Google Drive** (Connect Google Drive) in the sidebar. Select a Drive for desktop folder, or sign in with read-only Drive access and choose a cloud folder. A cloud connection lists names and paths first. Select the handoff document and click **读取正文并索引** (Read and index text) to read and search its contents.

![The Mac app with Connect Google Drive in the sidebar, the handoff document selected in the middle and the two original instructions on the right](./docs/images/drive-reader.png)

2. Click **整理为上下文** (Create a context record). Write the decision for the next shift and quote the sentence that supports it. ContextLand checks the quotation against the indexed text. Preview the Markdown, then save it in the workspace’s `records/` folder. The record carries the original link, Drive file ID, indexed modification time and a SHA-256 digest of the evidence read.

![Markdown preview showing the incoming shift’s decision, its checked quotation, the link to the original Google Doc and controls to copy or save the record](./docs/images/context-record.png)

3. From that workspace, the next shift or its agent can run `contextland search "北堤基准" --json` to find the decision, then `contextland get <record-id> --json` to read the evidence. The excerpt travels with the Markdown file. Opening the original still requires the recipient’s own Google Drive access.

The Mac 0.3.0 download runs on Apple silicon with macOS 14 or later. It has an ad-hoc signature and has not been notarized by Apple. CLI 0.1.1 installs separately. [Mac release](https://github.com/chicogong/contextland/releases/tag/mac-v0.3.0) · [Build and supported formats](./apps/macos/README.en.md)

### When only the filename appears

Drive lists a folder before downloading any files. Select a photo or a Word, Excel or PowerPoint document and click **下载并预览** (Download and preview). The current version is available offline after a successful download. For a Google Doc, click **读取正文并索引** (Read and index text) to search or quote its words. In a workspace, follow a record to its source manifest or see which records refer to that source. [File relationships, flow and folder layout](./docs/architecture.md) · [Product roadmap](./docs/roadmap.md) · [Word preview screenshot](./docs/images/drive-office-preview.png)

![The downloaded tide-station image is visible in the reader, including the water-level readings. The cloud status indicates that this version is available offline.](./docs/images/drive-image-preview.png)

## Start a workspace

Use Node.js 24+ and Git 2.36+. Install the CLI from the public npm registry and use your usual Git author identity. The same tarball is available as a release asset for offline installation. [npm package](https://www.npmjs.com/package/contextland) · [CLI release](https://github.com/chicogong/contextland/releases/tag/v0.1.1)

```sh
npm install -g contextland@0.1.1
contextland --version
contextland init ./research --template personal
cd research
contextland record add --title "Field recorder" --body "Project Lark uses 48 kHz audio."
contextland search "48 kHz"
contextland diff
```

With no directory argument, `contextland init` creates `~/ContextLand`. Run subsequent commands there or pass `--workspace ~/ContextLand`. To attach an existing knowledge repository, run `contextland init .` at its root. Existing Markdown is searchable, including Chinese paths and one-character queries.

## Import, verify and review

```sh
node -e "require('node:fs').writeFileSync('../lark-sample.txt', 'Fictional Lark recording, 48 kHz.\n', {flag:'wx'})"
contextland ingest ../lark-sample.txt --dry-run
contextland ingest ../lark-sample.txt --summary "The 48 kHz recording passed the listening review." --json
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

The default original-files directory is `storage/`. For a new workspace, choose an existing directory with `contextland storage set "/path/to/originals"`. If you already have sources, copy the existing originals to that directory first. The command checks current sources and CAS originals retained in reachable Git history before switching. You can remap an unavailable old directory. Each machine keeps its own mapping.

- Managed import writes one copy per digest under `objects/sha256/`.
- `contextland ingest "/path/to/originals/Reports/june.pdf" --mode reference` keeps the file at its existing relative path. Editing its bytes is detectable.
- For Google Drive for desktop, select an available offline folder inside the local Drive mount as the original-files directory. Keep the Git workspace outside that mount. Your installed provider transfers files. Wait for originals to arrive on the second device, then run `storage set` and `validate` there.
- `storage orphans` inventories unreferenced objects and objects retained by Git history. It also lists interrupted copies under `temporary_files`. The inventory is read-only.

## Agents and Git collaboration

```sh
contextland skill install --agent codex
contextland skill install --agent claude
contextland workspace list --json
contextland --workspace . doctor --json
```

The installers use `~/.agents/skills` and `~/.claude/skills` respectively. Use `--dest <skills-directory>` for a project or another compatible agent. Give both agents access to the intended workspace. Ask one to record a decision and the other to recall it with the Record and Source IDs.

`sync` previews the current branch and configured `origin` offline. After reviewing the destination and contents, run `sync --apply` to synchronize the same branch name. A clean worktree and fast-forward history are required. Private, restricted or unclassified knowledge in any outgoing commit needs explicit `--allow-sensitive`. Teammates can push a feature branch and use their host's pull request review. Keep audiences with different access rights in separate repositories.

Run `contextland --help` or `contextland <command> --help` for options. All data commands accept `--json`. Errors return a nonzero status. Source and integration guides are in [CONTRIBUTING](https://github.com/chicogong/contextland/blob/main/CONTRIBUTING.md) and [SECURITY](https://github.com/chicogong/contextland/blob/main/SECURITY.md).

<p align="center"><img src="https://raw.githubusercontent.com/chicogong/contextland/main/assets/land.svg" width="72" height="75" alt="ContextLand 分层土地标志"></p>

# ContextLand · 知识领地

用 Markdown 保存可读的知识，用 Git 审阅修改，把原始资料放在自己控制的存储中。Codex 和 Claude Code 可以通过同一个 Skill 使用相同的记录和来源。

[English](https://github.com/chicogong/contextland#readme) · [开放格式](https://github.com/chicogong/contextland/blob/main/docs/specification.md) · [架构与决策](https://github.com/chicogong/contextland/blob/main/docs/architecture.md)

## 建立知识库

需要 Node.js 24 或更高版本以及 Git。以下是一个虚构的录音项目。首次提交前，请先配置自己的 Git 作者信息。

```sh
npx contextland init ./research --template personal
cd research
npx contextland record add --title "现场录音" --body "云雀项目采用 48 kHz 采样率。"
npx contextland search "录音"
npx contextland diff
```

如需长期使用，运行 `npm install -g contextland`。下文使用安装后的命令。直接运行 `contextland init` 会创建 `~/ContextLand`。若已有知识库，在 Git 仓库根目录运行 `contextland init .` 即可接入。中文目录、自定义笔记目录、没有元数据的 Markdown，以及单个汉字的搜索词都可使用。

## 导入并核对资料

```sh
contextland ingest ../benchmark.pdf --dry-run
contextland ingest ../benchmark.pdf --summary "48 kHz 的录音通过了试听评审。" --json
contextland validate
contextland search "试听" --json
contextland diff
```

导入结果包含 Source ID、Record ID、内容哈希和两个文件路径。摘要由你或 Agent 提供；原件保留在自己的存储目录。重复导入同一份资料会保留原有笔记和后续修改。初次提交时，把 `contextland.yaml`、`.gitignore` 和审阅过的文件逐一列出。下面的示例 ID 需要换成实际导入结果。

```sh
contextland commit -m "归档试听结论" contextland.yaml .gitignore sources/src_ID.yaml records/rec_ID.md
contextland history
contextland get rec_ID --json
contextland source locate src_ID
contextland record update rec_ID --if-match REVISION --body "补充复核后的结论。"
contextland entity add "云雀项目" --type project
```

`REVISION` 来自 `get` 的 `revision` 字段。若其他人已经修改了笔记，CLI 会要求重新读取后再更新。`record add` 与 `record update` 都支持 `--source`、`--entity`、`--tag` 和 `--sensitivity`。

## 本地、NAS 和 Google Drive 同步目录

默认原件目录为 `storage/`。新库可通过 `contextland storage set "/本机/原件目录"` 绑定已有文件夹。迁移有数据的知识库时，先把原件完整复制到新目录，再运行这条命令。所有已引用的原件通过哈希校验后，映射才会切换。每台设备独立配置映射。

- 托管模式按 SHA-256 去重，把原件保存在 `objects/sha256/` 下。
- `contextland ingest "/本机/原件目录/报告/六月.pdf" --mode reference` 保留原有目录。后续校验能发现原件内容发生变化。
- 使用 Google Drive 桌面版时，把本地 Drive 中可以离线访问的文件夹设为原件目录。Git 工作区应放在同步目录外。第二台设备等同步客户端传完原件，再运行 `storage set` 和 `validate`。
- `storage orphans` 只读盘点未引用的对象，并标出 Git 历史仍然引用的原件。

## 跨 Agent 和团队协作

```sh
contextland skill install --agent codex
contextland skill install --agent claude
contextland workspace list --json
contextland --workspace ./research doctor --json
```

Codex 和 Claude Code 的默认安装目录分别为 `~/.agents/skills` 和 `~/.claude/skills`。可用 `--dest <技能父目录>` 指定项目目录或其他兼容 Agent。让两个 Agent 访问同一知识库，即可让其中一个记录决策，再让另一个按记录和来源 ID 找回证据。

`sync` 离线预览当前分支和 Git 的 `origin`。审阅目标和内容后，可执行 `sync --apply` 同步远端同名分支。工作区需要干净，历史需要能快进。待上传的任意历史提交含私有、受限或未分级知识时，需要显式使用 `--allow-sensitive`。团队可通过独立分支和托管平台的 PR 审核协作。不同访问权限的资料应放在独立仓库。

`contextland --help` 和 `contextland <命令> --help` 提供完整参数。数据命令均支持 `--json`，异常会返回非零退出码。构建与隐私说明见 [贡献指南](https://github.com/chicogong/contextland/blob/main/CONTRIBUTING.md) 和 [安全说明](https://github.com/chicogong/contextland/blob/main/SECURITY.md)。

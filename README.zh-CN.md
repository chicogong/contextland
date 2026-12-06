<p align="center"><img src="https://raw.githubusercontent.com/chicogong/contextland/main/assets/contextland.png" width="92" height="92" alt="ContextLand"></p>

<h1 align="center">ContextLand · 知识领地</h1>
<p align="center">在 Mac 上看见自己的资料，把有出处的判断交给个人 Agent。</p>

<p align="center">
  <a href="https://github.com/chicogong/contextland/actions/workflows/ci.yml"><img src="https://github.com/chicogong/contextland/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/chicogong/contextland/releases/tag/mac-v0.3.0"><img src="https://img.shields.io/badge/macOS-0.3.0-316BB5" alt="Mac 0.3.0"></a>
  <a href="https://www.npmjs.com/package/contextland"><img src="https://img.shields.io/npm/v/contextland?label=npm" alt="npm"></a>
  <a href="https://github.com/chicogong/contextland/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-596573" alt="Apache 2.0"></a>
</p>

[下载 Mac 版 · Apple 芯片](https://github.com/chicogong/contextland/releases/download/mac-v0.3.0/ContextLand-Mac-0.3.0-arm64.zip) · [Mac 使用手册](./apps/macos/README.md) · [Mac 窗口图集](./docs/screenshots.md) · [npm 命令行](https://www.npmjs.com/package/contextland) · [English](./README.md)

拍摄素材在移动硬盘，家庭文件在 Drive，工作决定写在 Git。主页把这些位置里的资料放在一起，按个人、家庭、工作和学习浏览。选中云端材料时可以按需读取正文或预览。决定交给 Agent 的内容由你写成 Markdown，连同出处一起审阅，再选择是否提交到 GitHub。

![原生 Mac 主页显示资料分区、上下文记录类别和最近更新的资料](./docs/images/library-home.png)

## 从 Google Drive 原文到下一班的交接记录

虚构的潮汐观测站要换班了。下一班该用哪个潮位基准，又该怎样复核？值班人打开 Google Drive 里的《交接约定》，找到两句话：“潮标采用北堤基准。”“值班人须二次核对。”下面两张截图来自实际运行的 Mac 客户端，展示同一份文档的交接过程。

1. 在左栏点 **连接 Google Drive**。可以选择 Drive 桌面同步目录，也可以用只读权限登录云端，选定项目文件夹。云端先列出名称和路径。选中《交接约定》，点 **读取正文并索引**，就能在右栏阅读原文，也能按正文搜索。

![Mac 客户端左栏显示「连接 Google Drive」，中栏选中《交接约定》，右栏显示潮位基准和复核要求的原文](./docs/images/drive-reader.png)

2. 点 **整理为上下文**，写下“下一班继续使用北堤基准，交班前复核两次。”从原文摘录“值班人须二次核对。”应用会在已读取的正文中核对引文。预览后，把 Markdown 保存到工作区的 `records/`。记录随附云端原件链接、Drive 文件 ID、索引时的修改时间，以及此次读取内容的 SHA-256。

![Markdown 预览显示下一班的判断、核对过的引文、Google 原件链接，以及复制给 Agent 和保存按钮](./docs/images/context-record.png)

3. 下一班或其 Agent 在同一工作区运行 `contextland search "北堤基准" --json` 即可找到记录，再用 `contextland get <记录ID> --json` 读取判断和依据。转发 Markdown 也会分享其中的摘录。要打开 Google 原件，接收人仍需有自己的 Drive 访问权限。

Mac 0.3.0 下载包适用于 Apple 芯片和 macOS 14 及以上，已作本机 ad-hoc 签名，尚未通过 Apple 公证。CLI 0.1.1 可单独安装。[Mac 发布说明](https://github.com/chicogong/contextland/releases/tag/mac-v0.3.0) · [构建与文件支持范围](./apps/macos/README.md)

### 为什么有时只看见文件名

打开 Drive 文件夹时，应用先列出名称和路径。选中照片或 Word、Excel、PowerPoint 文档，点 **下载并预览** 才取回该文件，成功后离线也能看。Google 文档可以点 **读取正文并索引**，随后能按正文搜索和逐字摘录。在工作区里，既能从记录找到原件清单，也能从清单看到哪些判断引用了它。[文件关系、流转图与目录布局](./docs/architecture.md) · [后续计划](./docs/roadmap.md) · [Word 文档预览截图](./docs/images/drive-office-preview.png)

![下载后的观测图已显示在阅读区，图中的水位读数可以直接查看，顶部显示此版本可离线预览。](./docs/images/drive-image-preview.png)

## 建立知识库

需要 Node.js 24+ 和 Git 2.36+。从公共 npm 注册表安装 CLI，Git 使用自己的作者信息。需要离线安装时，可下载同一份压缩包。[npm 包](https://www.npmjs.com/package/contextland) · [CLI 发布附件](https://github.com/chicogong/contextland/releases/tag/v0.1.1)

```sh
npm install -g contextland@0.1.1
contextland --version
contextland init ./research --template personal
cd research
contextland record add --title "现场录音" --body "云雀项目采用 48 kHz 采样率。"
contextland search "录音"
contextland diff
```

直接运行 `contextland init` 会创建 `~/ContextLand`，随后在该目录下运行命令，或传入 `--workspace ~/ContextLand`。若已有知识库，在 Git 仓库根目录运行 `contextland init .` 即可接入。中文目录、自定义笔记目录、普通 Markdown 与单字检索均可使用。

## 导入并核对资料

```sh
node -e "require('node:fs').writeFileSync('../lark-sample.txt', 'Fictional Lark recording, 48 kHz.\n', {flag:'wx'})"
contextland ingest ../lark-sample.txt --dry-run
contextland ingest ../lark-sample.txt --summary "48 kHz 的录音通过了试听评审。" --json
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

默认原件目录为 `storage/`。新库可通过 `contextland storage set "/本机/原件目录"` 绑定已有文件夹。迁移有数据的知识库时，先把原件完整复制到新目录，再运行这条命令。切换前会校验当前来源，以及本地 Git 历史仍引用的 CAS 原件。旧目录离线时也能重新绑定。每台设备独立配置映射。

- 托管模式按 SHA-256 去重，把原件保存在 `objects/sha256/` 下。
- `contextland ingest "/本机/原件目录/报告/六月.pdf" --mode reference` 保留原有目录。后续校验能发现原件内容发生变化。
- 使用 Google Drive 桌面版时，把本地 Drive 中可以离线访问的文件夹设为原件目录。Git 工作区应放在同步目录外。第二台设备等同步客户端传完原件，再运行 `storage set` 和 `validate`。
- `storage orphans` 只读盘点未引用的对象，并标出 Git 历史仍然引用的原件与中断导入留下的临时文件。

## 跨 Agent 和团队协作

```sh
contextland skill install --agent codex
contextland skill install --agent claude
contextland workspace list --json
contextland --workspace . doctor --json
```

Codex 和 Claude Code 的默认安装目录分别为 `~/.agents/skills` 和 `~/.claude/skills`。可用 `--dest <技能父目录>` 指定项目目录或其他兼容 Agent。让两个 Agent 访问同一知识库，即可让其中一个记录决策，再让另一个按记录和来源 ID 找回证据。

`sync` 离线预览当前分支和 Git 的 `origin`。审阅目标和内容后，可执行 `sync --apply` 同步远端同名分支。工作区需要干净，历史需要能快进。待上传的任意历史提交含私有、受限或未分级知识时，需要显式使用 `--allow-sensitive`。团队可通过独立分支和托管平台的 PR 审核协作。不同访问权限的资料应放在独立仓库。

`contextland --help` 和 `contextland <命令> --help` 提供完整参数。数据命令均支持 `--json`，异常会返回非零退出码。构建与隐私说明见 [贡献指南](https://github.com/chicogong/contextland/blob/main/CONTRIBUTING.md) 和 [安全说明](https://github.com/chicogong/contextland/blob/main/SECURITY.md)。

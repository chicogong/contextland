# Architecture / 架构

The CLI in `packages/cli` builds on `packages/core`. The core opens a selected workspace, validates four objects, searches Markdown and metadata, streams original files through a storage adapter and invokes native Git. `skills/contextland` gives local agents one common workflow. The release contains one executable, the portable skill, three templates and four open schemas.

CLI 负责交互，Core 实现工作区、知识读写、文件存储和 Git 操作。个人、家庭、团队模板共享引擎。可读的文件格式让用户在卸载 CLI 后继续使用资料。

The SwiftUI app in `apps/macos` reads local folders and selected Google Drive folders through its bundled Node bridge. It keeps its SQLite search index on the Mac. A user can export a decision and its evidence as a Core v1 Markdown record that the CLI and agents can read. [Drive access, caches and provenance](adr/0003-mac-drive.md)

Mac 客户端用 SwiftUI 显示资料，通过随包的 Node 桥接程序读取本机或选定的 Google Drive 目录。SQLite 搜索索引保存在 Mac 上。用户可以把判断和原文依据保存为 Core v1 Markdown，交给 CLI 和 Agent 检索。[Drive 接入、缓存与出处记录](adr/0003-mac-drive.md)

Each Mac source may have a local area assignment in `library.json`. Home and area views query the local index. A selected source, area or record type controls the list, search and timeline. Area assignments and preview caches stay on that Mac. An exported Markdown record can travel to a separate workspace for review.

个人、家庭、工作和学习是本机资料分区，一个来源可归入一个分区。以前接入的来源默认待归类。主页和跨来源筛选使用 SQLite，浏览分区不会读取云端文件正文。下图说明导出记录后，Agent 怎样追溯原件。

## 文件关系 / File relationships

```mermaid
flowchart LR
    R["判断记录 · Markdown record"]
    M["原件清单 · Source manifest"]
    O["原件 · File in storage"]
    E["实体 · Project or person"]
    G["云端原件 · Google Drive file"]
    R -->|"sources · src_ID"| M
    M -->|"object_key + SHA-256"| O
    R -->|"entities · ent_ID"| E
    R -.->|"Markdown 出处 · URL + Drive ID"| G
```

实线表示工作区内的结构化引用。「校验并定位原件」会比对原件大小和哈希。打开清单或实体可以查看同一来源内引用它的记录。虚线表示阅读 Drive 后写入 Markdown 正文的出处，原文链接沿用 Google 访问权限。重名文件依靠 ID 区分。

Solid lines are structured workspace references. The Mac reader resolves them within the selected source and shows incoming record references on manifests and entities. The dotted line is provenance stored in the exported Markdown body. Opening the Drive original requires access to that file. [文件关系图 / PNG](images/file-relations.png)

## 文件流转 / From a file to a handoff

```mermaid
flowchart TD
    D["Drive 云端文件夹 / Cloud folder"] -->|"名称、路径、版本 / Metadata"| I["可搜索的文件列表 / Local index"]
    L["本机目录 / Local folder"] -->|"文件名及支持的本机正文 / Local scan"| I
    I --> S["选中文件 / Select a file"]
    S -->|"下载并预览 / On demand"| V["图片或 Office 画面 / Visual preview"]
    S -->|"读取正文 / Read content"| T["可搜索的正文 / Indexed text"]
    S -->|"其他格式 / Other formats"| F["Finder 或云端原件 / Open original"]
    V --> C["写下判断 / Write the decision"]
    T -->|"可核对逐字摘录 / Check a quote"| C
    C --> M["保存 Markdown / Save record"]
    M --> A["同事或 Agent 检索 / Retrieve and verify"]
```

云端列表和搜索不会下载原件。用户打开预览时才传输所选文件，按来源、文件 ID 和版本管理缓存。云端变版后，刷新会使旧预览失效。两种检索回答不同的问题。文件名和路径告诉你材料在哪里，已索引的正文可以回答材料写了什么。

Browsing and searching use the local inventory. Reading a cloud file fetches its content on demand. Cached previews can be reopened offline. A later inventory invalidates a changed version, while an exported record retains the evidence reviewed at the time. [文件流转图 / PNG](images/file-flow.png)

## 源码目录 / Repository layout

| Location                                        | Responsibility / 职责                                                                                                      |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `apps/macos/Sources/`                           | Native navigation, Markdown, PDF, image and Office readers / 原生窗口和阅读器                                              |
| `apps/macos/bridge/`                            | Format detection, local and Drive scanning, SQLite queries and evidence export / 文件分类、索引、关系查询与导出            |
| `apps/macos/Demo/`, `apps/macos/Tools/`         | Fictional workspace and sample originals in Demo. Build helpers and package/window tests in Tools / 示例原件与构建验收工具 |
| `packages/core/`, `packages/cli/`               | Shared workspace logic and the installable `contextland` command / 工作区引擎和 CLI                                        |
| `schemas/`, `templates/`, `skills/contextland/` | Data contracts, workspace templates and the portable agent workflow / 格式、模板和 Agent 用法                              |
| `tests/`, `scripts/`, `docs/`                   | Cross-platform tests, packaging checks and design decisions / 回归、打包和设计依据                                         |

## 用户工作区 / Knowledge workspace

| Location                            | Contents / 内容                                                                   |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| `contextland.yaml`                  | Workspace identity, template and defaults / 工作区身份及默认策略                  |
| `records/` or custom Markdown paths | Records and notes / 知识记录及普通笔记                                            |
| `entities/` and `sources/`          | Named subjects and provenance / 主体和原件引用                                    |
| `storage/` or BYOS folder           | Original bytes / 原件                                                             |
| `.contextland/`                     | Machine-local storage mapping, transient locks / 本机映射和写入锁                 |
| `CONTEXTLAND_HOME/workspaces/`      | Per-computer workspace list. Defaults to `~/.contextland/workspaces` / 本机注册表 |

Read the [format specification](specification.md), [architecture decisions](adr/0001-local-first.md), [review and recovery decisions](adr/0002-review-integrity.md) and [roadmap](roadmap.md).

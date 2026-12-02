# Architecture / 架构

The CLI in `packages/cli` builds on `packages/core`. The core opens a selected workspace, validates four objects, searches Markdown and metadata, streams original files through a storage adapter and invokes native Git. `skills/contextland` gives local agents one common workflow. The release contains one executable, the portable skill, three templates and four open schemas.

CLI 负责交互，Core 实现工作区、知识读写、文件存储和 Git 操作。个人、家庭、团队模板共享引擎。可读的文件格式让用户在卸载 CLI 后继续使用资料。

| Location                            | Contents / 内容                                                                   |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| `contextland.yaml`                  | Workspace identity, template and defaults / 工作区身份及默认策略                  |
| `records/` or custom Markdown paths | Records and notes / 知识记录及普通笔记                                            |
| `entities/` and `sources/`          | Named subjects and provenance / 主体和原件引用                                    |
| `storage/` or BYOS folder           | Original bytes / 原件                                                             |
| `.contextland/`                     | Machine-local storage mapping, transient locks / 本机映射和写入锁                 |
| `CONTEXTLAND_HOME/workspaces/`      | Per-computer workspace list. Defaults to `~/.contextland/workspaces` / 本机注册表 |

Read the [format specification](specification.md), [architecture decisions](adr/0001-local-first.md), [review and recovery decisions](adr/0002-review-integrity.md) and [roadmap](roadmap.md).

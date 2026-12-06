# Roadmap / 路线图

| Milestone              | Outcome / 验收目标                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1 format and storage | Initialize, preserve, find, edit, validate and migrate a knowledge workspace / 工作区、原件、知识读写及迁移                                     |
| 0.1 Git and agents     | Review exact paths, share an authorized branch and retrieve the same knowledge across agents / Git 审阅与跨 Agent 复用                          |
| 0.1 release            | Cross-platform CI, inspected package, clean installation and registry verification / 安装与发布验证                                             |
| Mac 0.2.0              | Read-only Drive, search and verified Markdown handoffs / 只读 Drive、检索与可追溯交接                                                           |
| Mac 0.2.1              | Find ordinary local files, preview Drive photos and Office files on demand and follow incoming record references / 文件可见、按需预览与反向引用 |
| Mac 0.3.0              | 资料主页、分区、原生阅读缩放和跨来源检索。Home, source areas, media inventory and native zoom.                                                  |

## 后续顺序 / Next milestones

| Priority                                          | User problem and value / 痛点与价值                                                                                | Acceptance / 验收条件                                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 · 缓存管理 / Cache controls                     | 经常出差的人需要指定哪些资料离线可看，并能回收磁盘空间。Travelers need control over offline files and disk use.    | 能查看每个来源的缓存占用，清除一项后仍能搜索文件名、保留标签并重新下载。Show usage and verify eviction and re-download without losing tags.            |
| 2 · 可引用的 Office 正文 / Searchable Office text | 看得到页面之后，下一步是按原句找回材料、核对页码或工作表。People need a verifiable excerpt from a visual document. | 用虚构 DOCX、XLSX、PPTX 验证段落、工作表或幻灯片定位。只有能回到原文的文本才提供逐字摘录。Test location-aware excerpts against the original documents. |
| 3 · 依据变化 / Evidence changes                   | Drive 文件更新后，复核者需要知道哪些已保存判断值得重看。Reviewers need to find decisions affected by a change.     | 以稳定 ID 关联用户明确授权的工作区，新旧判断可对照。重名和无权限原件有单独用例。Test version comparisons, duplicate names and permission boundaries.   |

MCP、WebDAV 和其他来源适配仍是候选。优先级取决于能否缩短从原件到交接的步骤。Changes to the public format or publication boundaries require an ADR.

下一轮继续用相同的万份资料分别测量首次索引、重复筛选和打开列表，并记录版本升级成本。已验收十万份混合资料。下一阶段在来源变更、硬盘离线与重新接入时重复测量。功能迭代按上述验收条件推进。

Repeat the 10,000-file cold-index and warm-browse comparison on each release. The 100,000-file mixed inventory is covered. Repeat it with disconnected drives and source changes.

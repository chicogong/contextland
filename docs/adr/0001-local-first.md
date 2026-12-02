# Accepted decisions for v0.1 / 已采纳的架构决策

## 001 · Git and user-owned storage

Git versions knowledge and provenance. Original bytes belong to a separately mapped filesystem directory. A portable relative key and digest survive storage migration. A directory adapter supports ordinary disks, mounted NAS and available local sync folders. The configured client handles cloud transfer.

Git 管理知识和引用，用户自选目录管理原件。每台机器单独绑定路径，迁移时校验全部引用。托管模式去重，引用模式保留目录结构。

## 002 · Recoverable imports and independent edits

Verify the original, write the Source, then write a linked Record. A CAS source and its initial record use IDs derived from the SHA-256. A reference-mode ID also includes the relative key. Retry fills missing metadata and preserves completed edits. A renewable filesystem lock serializes cooperating writers. Atomic file creation prevents clobbering an existing ID. A digest of the record text guards updates against stale revisions. Orphan inventory is read-only.

先验原件，再写来源和记录。导入可重试，写入有工作区锁，更新需要匹配读取时的版本。不同步不同机器上的本地锁，跨设备冲突由 Git 处理。

## 003 · Retrieval and distribution

Scan Markdown and metadata with Unicode substring matching. This supports short Chinese queries without index migrations. SQLite, embeddings and MCP are later milestones. One npm package includes both internal TypeScript modules, local assets and a portable Agent Skill. This keeps `npx contextland init` a complete entry point.

首版直接扫描笔记和元数据，支持中文单字及双字检索。主包包含 CLI、核心实现、Schema、模板与 Skill，无需模型服务。

## 004 · Git review, sync and privacy

Commit explicit files against a validated candidate tree. Leave other staged files alone. Sync is opt-in, fast-forward only, and targets a single named branch on origin. Review every outgoing snapshot so deleting a private record later cannot silently publish its history. Existing mixed-purpose repositories can use native Git for material outside the knowledge format. Separate repositories provide audience boundaries.

仅提交明确列出的文件，向远端发送知识需要单独操作。上传检查整个待推送历史。访问边界采用不同仓库，分类标签用于提醒和阻止意外上传。

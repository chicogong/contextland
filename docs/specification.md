# Open format v1 / 开放规范 v1

Schemas anchor the interchange format. Each document carries `schema_version: 1`. The four JSON Schemas use draft 2020-12. Their shapes are generated from the runtime validators and checked during build.

| Object                                        | Encoding                              | Identity      |
| --------------------------------------------- | ------------------------------------- | ------------- |
| [Workspace](../schemas/workspace.schema.json) | `contextland.yaml`                    | `ws_` prefix  |
| [Entity](../schemas/entity.schema.json)       | YAML below `entities/`                | `ent_` prefix |
| [Record](../schemas/record.schema.json)       | YAML frontmatter followed by Markdown | `rec_` prefix |
| [Source](../schemas/source.schema.json)       | YAML below `sources/`                 | `src_` prefix |

Dates are ISO calendar dates. Record bodies are UTF-8 Markdown. Sources and entities are connected by stable IDs. Source bytes must match both `bytes` and `sha256`. The storage alias `default` maps to the local original-files directory. A CAS key is `objects/sha256/<64 lowercase hex digits>`. A reference key is portable, relative to the storage root and outside the reserved `objects` tree. Cross-object references, path confinement, hash integrity and unique IDs are semantic checks in addition to the schemas.

普通 Markdown 可以使用自定义目录，也可没有 frontmatter。带 `schema_version` 或 `rec_` ID 的 frontmatter 按 Record 校验。未结构化笔记使用 `md:<相对路径>` 定位，移动文件会改变该定位符。结构化记录通过稳定 ID 寻址。文本文件上限为 4 MiB，原件按流计算哈希。

The `get` result includes the SHA-256 `revision` of the record file text. Pass it to `record update --if-match`. `search --json` includes the workspace ID, relative path, matching excerpt, date when available and related source keys. Digest equality verifies the same bytes. Authorship and factual accuracy require review of the evidence.

`init` creates or reopens a workspace. A cloned workspace can be opened directly, or registered with `init .`. `CONTEXTLAND_WORKSPACE` selects an explicit workspace. `--workspace` has precedence. Without either, commands discover the nearest workspace up to the current Git boundary.

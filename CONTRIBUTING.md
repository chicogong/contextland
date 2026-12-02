# Contributing / 参与开发

Use Node.js 24+, Git 2.36+ and pnpm 11.25.0. From the repository root run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm check
node scripts/smoke.mjs
```

`pnpm schemas:write` regenerates the public schemas following a deliberate model change. `pnpm exec biome check --write .` applies formatting and safe lint fixes. `pnpm changeset` records a user-facing change. For release, build, inspect the pack list, smoke-test the exact tarball, verify the registry identity and package ownership, and publish that tarball. Compare its SHA-512 integrity with the public registry and repeat the smoke from the registry version.

使用临时目录与虚构资料测试。涉及存储、同步或者开放数据格式的变更应记录 ADR。三平台 CI 会运行类型检查、格式检查、测试和实际打包安装。

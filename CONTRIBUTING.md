# Contributing / 参与开发

Use Node.js 24+, Git 2.36+ and pnpm 11.25.0. From the repository root run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm check
node scripts/smoke.mjs
```

`pnpm schemas:write` regenerates the public schemas following a deliberate model change. `pnpm exec biome check --write .` applies formatting and safe lint fixes. `pnpm changeset` records a user-facing change. For release, build, inspect the pack list, smoke-test the exact tarball, verify the registry identity and package ownership, and publish that tarball. Compare its SHA-512 integrity with the public registry and repeat the smoke from the registry version.

使用临时目录与虚构资料测试。涉及存储、同步或者开放数据格式的变更应记录 ADR。三平台 CI 会运行类型检查、格式检查、测试和实际打包安装。

## 打包和验收 / Packaging and acceptance

Run these commands from the repository root after installing dependencies. `cli:pack` places the npm tarball in the current directory. The smoke test enumerates the package allowlist, installs that exact tarball in an isolated prefix and runs the installed command. 开发时从仓库根目录执行，安装测试只写入临时目录。

```sh
pnpm cli:pack
node scripts/smoke.mjs ./contextland-0.1.1.tgz
pnpm mac:build
open apps/macos/dist/ContextLand.app
node apps/macos/Tools/package-smoke.mjs apps/macos/dist/ContextLand.app 10000
node apps/macos/Tools/drive-package-smoke.mjs apps/macos/dist/ContextLand.app
```

Only the CLI is an installable npm package. Core is built into the CLI and the Mac application uses its own app bundle. The versioned CLI tarball is distributed through GitHub Releases. Run `contextland --help` and `contextland <command> --help` for the installed version’s commands and flags. Mac builds require the toolchain and pinned rclone described in the app guide. [Mac build guide](apps/macos/README.en.md) · [Mac 构建指南](apps/macos/README.md) · [CLI 安装与使用](README.zh-CN.md)

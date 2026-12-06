# ContextLand for Mac

[简体中文](./README.md) · [Walkthrough with screenshots](../../README.md)

Use the Mac app to look up a source, check the original and save a decision that a colleague or agent can verify. The Mac interface is in Simplified Chinese.

## Build and open the app

Use macOS 14 or later, the Swift command line tools, Node.js 24, the pnpm version in the root `package.json` and rclone v1.75.2. Put rclone on your PATH or set `CONTEXTLAND_RCLONE` to its executable. From the repository root, run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm mac:build
open apps/macos/dist/ContextLand.app
```

The build targets the architecture of your Node executable and applies an ad-hoc signature. It includes Node, rclone, the PDF reader helper and the Drive and Keychain helper. If your Node distribution stores its full license in a nonstandard location, set `CONTEXTLAND_NODE_LICENSE` to that file. To build into another directory, choose an empty one, for example `pnpm mac:build ./release-mac`.

## Choose a source

Click **连接 Google Drive** (Connect Google Drive) in the sidebar or the first-run window. The two connection methods serve different setups.

| Source                           | What the app reads                                                                                                                                                                                                                                                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Drive for desktop                | Choose a detected account and project folder, or browse to a custom mirror. Local text and PDFs are searchable. Online-only placeholders stay online. Drive document pointers with a valid ID or link open in Google Drive. Mirrored files without a cloud ID can be located in Finder.                                                    |
| Drive cloud folder               | Use an existing rclone Drive connection or **登录 Google 账号** (Sign in to Google). New connections request read-only Drive access in the system browser. You can supply a desktop OAuth client JSON. Select a folder to list names, paths and metadata. Click **读取正文并索引** (Read and index text) on an item to fetch its contents. |
| Local folder or Git working tree | Click **添加文件夹** (Add folder). Ordinary folders index Markdown, TXT and PDFs. A ContextLand workspace also resolves source manifests, records, entities and verified originals. **浏览示例资料** (Browse sample material) opens the bundled fictional tide station.                                                                    |

Google Docs and Slides export as text. Sheets export the first worksheet as TSV. PDFs open in PDFKit. Text extraction reads up to 4 MiB of UTF-8 text. For PDFs up to 100 MiB, indexing reads up to 200 pages or approximately 1 MB of text. Scanned pages can be viewed. Searchable text on scanned pages requires an existing text layer.

Press ⌘F to search across sources or within the selected source. Narrow results by folder, type or tag. Use ⌘R to refresh. With automatic updates enabled, the running app checks cloud folder listings about every five minutes. The last complete index remains available after a network or permission error.

## Save a decision

1. Read the source and click **整理为上下文** (Create a context record). Give the decision a title and write your conclusion. An optional quotation must match the indexed text.
2. Click **预览上下文** (Preview record). The Markdown includes the source path, original link and file ID when available, modification information, and a digest when content has been read. A Sheets excerpt identifies the first worksheet as its scope.
3. Use **复制给 Agent** (Copy for an agent) or **保存 Markdown** (Save Markdown). Save in an initialized workspace’s `records/` folder to retrieve the record through the CLI. The record defaults to private and preserves a restricted source’s classification. A recipient of the Markdown can read the copied text. Google controls access to the original.

The Mac library, tags and readable SQLite search cache live in `~/Library/Application Support/ContextLand/Browser/`. App-created Drive configurations are encrypted using a password held in macOS Keychain. Existing rclone connections use their original configuration. Disconnect a source to remove it and its local tags from the library. Google account settings control revocation of the remote grant.

## Verify a build

```sh
pnpm check
node scripts/smoke.mjs
node apps/macos/Tools/package-smoke.mjs apps/macos/dist/ContextLand.app 10000
node apps/macos/Tools/drive-package-smoke.mjs apps/macos/dist/ContextLand.app
```

The first package test creates fictional files and checks indexing, search, previews, integrity, restarts and offline access. The Drive test exercises the bundled rclone executable against a local simulated Google service, including read-only login and document exports. To exercise the actual Mac window, compile `apps/macos/Tools/window-smoke.swift` with `xcrun swiftc -swift-version 5`. Pass the resulting executable and a screenshot directory as two additional arguments to the Drive test. The terminal running the window test needs macOS Accessibility and System Events automation permissions.

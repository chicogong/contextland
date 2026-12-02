# Working on ContextLand

Develop in this software repository. Put all test knowledge, Git origins, skill installs and workspace registrations under temporary directories. Set `CONTEXTLAND_HOME` in tests and use only fictional content. Run `pnpm check` and `node scripts/smoke.mjs` before shipping.

Keep published files explicitly allowlisted. The CLI is the only public npm package for 0.1. Keep the English and Chinese guides, Zod models, generated schemas and package tests in sync. Treat format changes and new network actions as architecture decisions. See [architecture](docs/architecture.md).

#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { main } from "../dist/cli/src/main.js";

const base = new URL("../", import.meta.url);
const { version } = JSON.parse(readFileSync(new URL("package.json", base), "utf8"));
await main(process.argv, fileURLToPath(base), version);

import { homedir } from "node:os";
import { join } from "node:path";
import { Command, CommanderError, Option } from "commander";
import { get, search, validate } from "../../core/src/catalog.js";
import { inside } from "../../core/src/files.js";
import { git } from "../../core/src/git-process.js";
import {
  addEntity,
  addRecord,
  ingest,
  orphans,
  type RecordInput,
  setStorage,
  updateRecord,
} from "../../core/src/knowledge.js";
import { type Sensitivity, sensitivity, template } from "../../core/src/model.js";
import { keyFor, mounted } from "../../core/src/storage.js";
import { commit, diff, history, repository, sync } from "../../core/src/versioning.js";
import { initSpace, listWorkspaces, openSpace } from "../../core/src/workspace.js";
import { installSkill } from "./skill.js";

function display(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return value.length
      ? value
          .map((item) => {
            if (item.snippet !== undefined)
              return `${item.title}  [${item.id}]\n  ${item.snippet}\n  ${item.path}`;
            if (item.commit) return `${item.commit.slice(0, 10)}  ${item.date}  ${item.message}`;
            if (item.root) return `${item.name}  ${item.root}${item.available ? "" : " (offline)"}`;
            return display(item);
          })
          .join("\n")
      : "No results.";
  if (value && typeof value === "object") {
    if ("patch" in value) return String(value.patch || "No pending knowledge changes.");
    return Object.entries(value)
      .map(([k, v]) => {
        if (k === "body") return `\n${v}`;
        if (Array.isArray(v)) return `${k}  ${v.join(", ")}`;
        return (
          k +
          "  " +
          (v && typeof v === "object"
            ? "\n" +
              display(v)
                .split("\n")
                .map((l) => `  ${l}`)
                .join("\n")
            : String(v))
        );
      })
      .join("\n");
  }
  return String(value);
}
const level = () =>
  new Option("--sensitivity <level>", "classification for this knowledge").choices(
    sensitivity.options,
  );
function recordOptions(cmd: Command) {
  return cmd
    .option("--body <text>", "Markdown knowledge or summary")
    .option("--type <kind>", "record type")
    .option("--tag <tag...>", "tags")
    .option("--source <id...>", "source IDs")
    .option("--entity <id...>", "entity IDs")
    .addOption(level());
}
interface InputFlags {
  title?: string;
  body?: string;
  type?: string;
  tag?: string[];
  source?: string[];
  entity?: string[];
  sensitivity?: Sensitivity;
}
function fields(opts: InputFlags): Partial<RecordInput> {
  return {
    title: opts.title,
    body: opts.body,
    type: opts.type,
    tags: opts.tag,
    sources: opts.source,
    entities: opts.entity,
    sensitivity: opts.sensitivity,
  };
}
export async function main(argv: string[], assets: string, version: string) {
  const machine = argv.includes("--json");
  const app = new Command()
    .name("contextland")
    .version(version)
    .description("User-owned knowledge for people and AI agents.")
    .option("-w, --workspace <directory>", "knowledge workspace")
    .option("--json", "machine-readable output")
    .exitOverride();
  app.configureOutput({
    writeErr: (msg) => {
      if (!machine) process.stderr.write(msg);
    },
  });
  const ws = () => openSpace(app.opts().workspace);
  const output = (value: unknown) => {
    process.stdout.write(`${machine ? JSON.stringify(value) : display(value)}\n`);
  };
  app
    .command("init [directory]")
    .description("Create or attach a knowledge workspace")
    .addOption(new Option("--template <kind>").choices(template.options).default("personal"))
    .option("--name <name>", "workspace display name")
    .action(async (dir, opts) =>
      output(
        await initSpace(
          dir ||
            app.opts().workspace ||
            process.env.CONTEXTLAND_WORKSPACE ||
            join(homedir(), "ContextLand"),
          opts.template,
          assets,
          opts.name,
        ),
      ),
    );
  app
    .command("doctor")
    .description("Check Git and workspace integrity")
    .action(async () => {
      const environment = {
        node: process.versions.node,
        git: git(process.cwd(), ["--version"]).trim(),
      };
      const version = /git version (\d+)\.(\d+)/.exec(environment.git);
      if (
        !version ||
        Number(version[1]) < 2 ||
        (Number(version[1]) === 2 && Number(version[2]) < 36)
      )
        throw new Error("ContextLand requires Git 2.36 or newer.");
      let space: Awaited<ReturnType<typeof openSpace>>;
      try {
        space = await ws();
      } catch (error) {
        if (
          !app.opts().workspace &&
          !process.env.CONTEXTLAND_WORKSPACE &&
          error instanceof Error &&
          error.message.startsWith("Workspace not found")
        ) {
          output({ ...environment, workspace: null });
          return;
        }
        throw error;
      }
      await repository(space);
      output({
        ...environment,
        root: space.root,
        storage: space.store,
        ...(await validate(space)),
      });
    });
  app
    .command("workspace")
    .command("list")
    .description("List locally registered knowledge workspaces")
    .action(async () => output(await listWorkspaces()));
  app
    .command("ingest <file>")
    .description("Preserve an original and create a linked Markdown record")
    .addOption(new Option("--mode <mode>").choices(["cas", "reference"]).default("cas"))
    .option("--dry-run", "preview without writing")
    .option("--title <title>", "record title")
    .option("--summary <text>", "verified summary for the record")
    .addOption(level())
    .action(async (file, o) => output(await ingest(await ws(), file, o)));
  app
    .command("get <id>")
    .description("Read a record, entity, plain Markdown or source manifest")
    .action(async (id) => output(await get(await ws(), id)));
  app
    .command("search <query>")
    .description("Substring search across Markdown and metadata")
    .option("--limit <n>", "maximum results", "20")
    .action(async (q, o) => output(await search(await ws(), q, Number(o.limit))));
  const record = app.command("record").description("Write or revise structured Markdown");
  recordOptions(record.command("add").requiredOption("--title <title>", "record title")).action(
    async (o) => output(await addRecord(await ws(), { ...fields(o), title: o.title })),
  );
  recordOptions(
    record
      .command("update <id>")
      .option("--title <title>", "new title")
      .requiredOption("--if-match <revision>", "revision from get"),
  ).action(async (id, o) => {
    const updates = fields(o);
    if (Object.values(updates).every((v) => v === undefined))
      throw new Error("Specify a field to update.");
    output(await updateRecord(await ws(), id, o.ifMatch, updates));
  });
  app
    .command("entity")
    .command("add <name>")
    .option("--type <type>", "entity type", "subject")
    .addOption(level())
    .action(async (name, o) => output(await addEntity(await ws(), name, o.type, o.sensitivity)));
  app
    .command("source")
    .command("locate <id>")
    .description("Verify an original and print its local path")
    .action(async (id) => {
      const space = await ws();
      const item = await get(space, id);
      if (item.kind !== "source") throw new Error("Expected a Source ID.");
      await (await mounted(space)).verify(item.meta);
      output({ id, path: await inside(space.store, keyFor(item.meta)), sha256: item.meta.sha256 });
    });
  const storage = app.command("storage").description("Manage the original-files directory");
  storage.command("show").action(async () => {
    const s = await ws();
    output({ storage: s.store });
  });
  storage
    .command("set <directory>")
    .description("Verify originals at an existing directory and bind it locally")
    .action(async (dir) => output(await setStorage(await ws(), dir)));
  storage
    .command("orphans")
    .description("Read-only inventory of unreferenced and historical CAS objects")
    .action(async () => output(await orphans(await ws())));
  app
    .command("validate")
    .description("Check schemas, links, secret patterns and original bytes")
    .action(async () => output(await validate(await ws())));
  app
    .command("diff")
    .description("Review pending knowledge changes, including new files")
    .action(async () => output(await diff(await ws())));
  app
    .command("commit <paths...>")
    .description("Commit only the named workspace-relative files")
    .requiredOption("-m, --message <message>", "commit message")
    .action(async (paths, o) => output(await commit(await ws(), paths, o.message)));
  app
    .command("history")
    .description("Show Git history")
    .option("--limit <n>", "maximum commits", "20")
    .action(async (o) => output(await history(await ws(), Number(o.limit))));
  app
    .command("sync")
    .description("Preview or explicitly fast-forward the current branch with origin")
    .option("--apply", "fetch and synchronize")
    .option("--allow-sensitive", "allow private or unclassified knowledge in outgoing history")
    .action(async (o) => output(await sync(await ws(), !!o.apply, !!o.allowSensitive)));
  app
    .command("skill")
    .command("install")
    .description("Install the portable ContextLand skill")
    .addOption(new Option("--agent <agent>").choices(["codex", "claude"]).default("codex"))
    .option("--dest <directory>", "skill parent directory")
    .action(async (o) => output(await installSkill(assets, o.agent, o.dest)));
  try {
    await app.parseAsync(argv);
  } catch (error) {
    if (error instanceof CommanderError && error.exitCode === 0) return;
    const message = error instanceof Error ? error.message : "Command failed.";
    if (machine) process.stderr.write(`${JSON.stringify({ error: message })}\n`);
    else if (!(error instanceof CommanderError)) process.stderr.write(`ContextLand: ${message}\n`);
    process.exitCode = 1;
  }
}

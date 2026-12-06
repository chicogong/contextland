import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { info } from "../../../packages/core/src/files.js";
import {
  type Account,
  accountSchema,
  type Cloud,
  driveId,
  folderMime,
  type RemoteFile,
  remoteFileSchema,
} from "./drive-types.js";
import { fileFormat, previewLimitMiB } from "./file-format.js";

const run = promisify(execFile);
export interface DriveAccess {
  accounts(): Promise<Account[]>;
  signIn(clientFile?: string): Promise<Account>;
  loginURL?: string;
  cancel(): void;
  root(account: Account): Promise<string>;
  forget(account: Account): Promise<void>;
  folders(account: Account, parent: string): Promise<RemoteFile[]>;
  children(account: Account, parents: string[], onlyFolders?: boolean): Promise<RemoteFile[]>;
  fetch(account: Account, file: RemoteFile, destination: string, format: string): Promise<void>;
}
function userMessage(error: unknown) {
  const e = error as { stderr?: string; code?: string; killed?: boolean };
  const msg = e.stderr || "";
  if (e.code === "ABORT_ERR") return "Google 登录已取消。";
  if (/invalid_grant|unauthorized_client|401|token has been expired/i.test(msg))
    return "Google 授权已失效，请重新连接账号。";
  if (/rateLimitExceeded|RATE_LIMIT_EXCEEDED|userRateLimitExceeded|429/i.test(msg))
    return "Google Drive 暂时限制了请求配额。请稍后重试，或使用桌面同步目录。";
  if (/403|forbidden|permissionDenied/i.test(msg))
    return "此账号没有读取该项的权限，或 Google 暂时限制了访问。";
  if (/404|not found/i.test(msg)) return "Google Drive 中找不到该项目，请刷新目录。";
  if (/password|decrypt|keychain/i.test(msg))
    return "无法解锁连接配置，请检查 macOS 钥匙串或本机 rclone 配置。";
  if (e.code === "ENOENT") return "应用缺少 Google Drive 连接工具，请重新解压完整应用。";
  return "Google Drive 连接失败，请检查网络和账号授权后重试。";
}
export class DriveClient implements DriveAccess {
  private login?: AbortController;
  loginURL = "";
  private readonly configs: string;
  private config(account: Account) {
    if (!/^Google-[a-f0-9]{8}$/.test(account.name)) throw new Error("本机登录名称无效。");
    return join(this.configs, `${account.name}.conf`);
  }
  constructor(
    home: string,
    private readonly binary: string,
  ) {
    this.configs = join(home, "drive-accounts");
  }
  private async command(
    args: string[],
    managed: boolean,
    options: {
      signal?: AbortSignal;
      timeout?: number;
      config?: string;
      captureLogin?: boolean;
    } = {},
  ) {
    const config = options.config;
    if (managed && !config) throw new Error("缺少本机账号配置。");
    const configArgs =
      config && managed ? ["--config", config, "--password-command", "contextland-drive-key"] : [];
    try {
      const child = run(
        this.binary,
        [
          ...args,
          ...configArgs,
          "--ask-password=false",
          "--log-level",
          "NOTICE",
          "--retries",
          "1",
          "--low-level-retries",
          "2",
          "--contimeout",
          "12s",
        ],
        {
          env: {
            ...process.env,
            PATH: `${dirname(this.binary)}:${process.env.PATH || "/usr/bin:/bin"}`,
          },
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
          timeout: options.timeout ?? 90000,
          signal: options.signal,
        },
      );
      if (options.captureLogin) {
        let tail = "";
        child.child.stderr?.on("data", (chunk: string | Buffer) => {
          tail = (tail + String(chunk)).slice(-4096);
          const link = tail.match(
            /http:\/\/127\.0\.0\.1:\d{1,5}\/auth\?state=[A-Za-z0-9_%-]+(?=\s)/,
          )?.[0];
          if (link && this.login?.signal === options.signal) this.loginURL = link;
        });
      }
      const { stdout, stderr } = await child;
      if (/search result INCOMPLETE/i.test(stderr)) throw new Error("incomplete");
      return stdout;
    } catch (error) {
      throw new Error(userMessage(error));
    }
  }
  private async list(managed: boolean) {
    if (managed) {
      if (!(await info(this.configs))) return [];
      return (await readdir(this.configs))
        .filter((f) => /^Google-[a-f0-9]{8}\.conf$/.test(f))
        .map((f) => ({ name: f.slice(0, -5), managed: true }));
    }
    const data = await this.command(
      ["listremotes", "--json", "--type", "drive", "--exact"],
      managed,
    );
    const rows = z.array(z.object({ name: z.string(), type: z.string() })).parse(JSON.parse(data));
    return rows
      .filter((r) => r.type === "drive")
      .flatMap((r) => {
        const a = accountSchema.safeParse({ name: r.name.replace(/:$/, ""), managed });
        return a.success ? [a.data] : [];
      });
  }
  async accounts() {
    const managed = await this.list(true);
    try {
      return [...managed, ...(await this.list(false))];
    } catch (error) {
      if (managed.length) return managed;
      throw error;
    }
  }
  private async check(account: Account) {
    if (!(await this.list(account.managed)).some((a) => a.name === account.name))
      throw new Error("此 Google Drive 连接已移除，请重新选择账号。");
  }
  async signIn(clientFile?: string) {
    if (this.login) throw new Error("已有一个 Google 登录窗口。");
    const controller = new AbortController();
    this.login = controller;
    const account = { name: `Google-${randomUUID().slice(0, 8)}`, managed: true };
    const tmp = join(this.configs, `.login-${randomUUID()}.conf`);
    try {
      await mkdir(this.configs, { recursive: true, mode: 0o700 });
      let initial = "";
      if (clientFile) {
        if (((await info(clientFile))?.size ?? Infinity) > 65536)
          throw new Error("请选择 Google 桌面应用的 OAuth 客户端 JSON。");
        const schema = z.object({
          installed: z.object({
            client_id: z.string().regex(/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/),
            client_secret: z.string().regex(/^[A-Za-z0-9._-]+$/),
          }),
        });
        let client: z.infer<typeof schema>["installed"];
        try {
          client = schema.parse(JSON.parse(await readFile(clientFile, "utf8"))).installed;
        } catch {
          throw new Error("请选择 Google Cloud 下载的桌面应用 OAuth 客户端 JSON。");
        }
        initial = [
          `[${account.name}]`,
          "type = drive",
          "scope = drive.readonly",
          `client_id = ${client.client_id}`,
          `client_secret = ${client.client_secret}`,
          "",
        ].join("\n");
      }
      await writeFile(tmp, initial, { flag: "wx", mode: 0o600 });
      await this.command(["config", "encryption", "set"], true, {
        config: tmp,
        signal: controller.signal,
      });
      await rm(`${tmp}.old`, { force: true });
      const auth = clientFile
        ? [
            "config",
            "update",
            account.name,
            "config_is_local",
            "true",
            "config_auth_no_browser",
            "true",
            "--no-output",
          ]
        : [
            "config",
            "create",
            account.name,
            "drive",
            "scope",
            "drive.readonly",
            "config_is_local",
            "true",
            "config_auth_no_browser",
            "true",
            "--no-output",
          ];
      await this.command(auth, true, {
        config: tmp,
        signal: controller.signal,
        timeout: 300000,
        captureLogin: true,
      });
      if (!(await readFile(tmp, "utf8")).includes("RCLONE_ENCRYPT_V0:"))
        throw new Error("账号配置加密未完成，请重新登录。");
      await chmod(tmp, 0o600);
      await rename(tmp, this.config(account));
      return account;
    } finally {
      this.login = undefined;
      this.loginURL = "";
      await rm(tmp, { force: true });
      await rm(`${tmp}.old`, { force: true });
    }
  }
  cancel() {
    this.login?.abort();
  }
  async forget(account: Account) {
    if (!account.managed) throw new Error("此连接由本机 rclone 管理。");
    const file = this.config(account);
    await rm(file, { force: true });
    await rm(`${file}.old`, { force: true });
  }
  private options(a: Account) {
    return a.managed ? { config: this.config(a) } : {};
  }
  async root(account: Account) {
    await this.check(account);
    // "root" identifies the selected connection's configured root, including a Shared Drive.
    // Root listing always goes through lsjson on that connection; nested queries use returned IDs.
    return "root";
  }
  async children(account: Account, parents: string[], onlyFolders = false) {
    await this.check(account);
    if (!parents.length) return [];
    if (parents.length === 1 && parents[0] === "root") {
      const args = [
        "lsjson",
        `${account.name}:`,
        "--max-depth",
        "1",
        "--drive-show-all-gdocs",
        "--drive-skip-shortcuts",
      ];
      if (onlyFolders) args.push("--dirs-only");
      else args.push("--hash-type", "MD5");
      const raw = JSON.parse(await this.command(args, account.managed, this.options(account)));
      const rows = z
        .array(
          z.object({
            ID: driveId,
            Name: z.string(),
            MimeType: z.string().optional(),
            IsDir: z.boolean(),
            ModTime: z.string().optional(),
            Size: z.number().optional(),
            Hashes: z.record(z.string(), z.string()).optional(),
          }),
        )
        .parse(raw);
      return rows.map((r) => ({
        id: r.ID,
        name: r.Name,
        mimeType: r.IsDir ? folderMime : (r.MimeType ?? "application/octet-stream"),
        modifiedTime: r.ModTime,
        size: r.Size !== undefined && r.Size >= 0 ? String(r.Size) : undefined,
        md5Checksum: r.Hashes?.MD5,
        parents: ["root"],
      }));
    }
    const query =
      `trashed = false and (${parents.map((id) => `'${driveId.parse(id)}' in parents`).join(" or ")})` +
      (onlyFolders ? ` and mimeType = '${folderMime}'` : "");
    const text = await this.command(
      ["backend", "query", `${account.name}:`, query],
      account.managed,
      this.options(account),
    );
    const data = JSON.parse(text);
    return z.array(remoteFileSchema).parse(data ?? []);
  }
  folders(account: Account, parent: string) {
    return this.children(account, [parent], true);
  }
  async fetch(account: Account, file: RemoteFile, destination: string, format: string) {
    await this.check(account);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    const args = [
      "backend",
      "copyid",
      `${account.name}:`,
      driveId.parse(file.id),
      destination,
      "--drive-skip-shortcuts",
      "--max-transfer",
      `${previewLimitMiB(fileFormat(file).kind) + 1}Mi`,
      "--cutoff-mode",
      "HARD",
    ];
    if (file.mimeType.startsWith("application/vnd.google-apps."))
      args.push("--drive-export-formats", format);
    if (file.resourceKey) args.push("--drive-resource-key", file.resourceKey);
    await this.command(args, account.managed, this.options(account));
  }
}
export async function inventory(client: DriveAccess, cloud: Cloud, excludes: string[]) {
  const root = await client.root(cloud.account);
  if (root !== cloud.rootId || (!cloud.parent && root !== cloud.folder))
    throw new Error("账号或连接的根目录已经改变，请重新选择云端来源。");
  // A parent listing distinguishes lost folder access from an accessible, empty folder.
  if (
    cloud.parent &&
    !(await client.folders(cloud.account, cloud.parent)).some((f) => f.id === cloud.folder)
  )
    throw new Error("来源文件夹已移动或访问权限已变化。请在 Google Drive 中重新选择位置。");
  const queue = [{ id: cloud.folder, path: "" }],
    seen = new Set<string>([cloud.folder]);
  const files: { file: RemoteFile; path: string }[] = [];
  while (queue.length) {
    const batch = queue.splice(0, 24),
      paths = new Map(batch.map((f) => [f.id, f.path]));
    for (const file of await client.children(
      cloud.account,
      batch.map((f) => f.id),
    )) {
      if (seen.has(file.id)) continue;
      const parent = file.parents?.find((p) => paths.has(p));
      if (!parent && batch.length > 1) throw new Error("云端目录关系不完整，已保留上次索引。");
      const prefix = paths.get(parent ?? batch[0].id) ?? "";
      const name = file.name.replaceAll("/", "／");
      const path = prefix ? `${prefix}/${name}` : name;
      seen.add(file.id);
      if (file.mimeType === folderMime) {
        if (!excludes.includes(name)) queue.push({ id: file.id, path });
      } else files.push({ file, path });
    }
  }
  return files;
}

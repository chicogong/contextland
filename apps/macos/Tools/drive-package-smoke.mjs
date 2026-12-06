import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { testBridge } from "./smoke-rpc.mjs";

const bundle = resolve(process.argv[2] || "apps/macos/dist/ContextLand.app");
const temp = await realpath(await mkdtemp(join(tmpdir(), "land-drive-package-")));
const workspaceMime = "application/vnd.google-apps.";
const folder = `${workspaceMime}folder`,
  doc = `${workspaceMime}document`,
  sheet = `${workspaceMime}spreadsheet`,
  slides = `${workspaceMime}presentation`;
const formats = {
  [doc]: ["text/plain"],
  [sheet]: ["text/tab-separated-values"],
  [slides]: ["text/plain"],
};
const pdf = await readFile(join(bundle, "Contents/Resources/Demo/手册/潮位观测表.pdf"));
const picture = join(temp, "现场照片.png");
execFileSync(
  "/usr/bin/sips",
  [
    "-s",
    "format",
    "png",
    join(bundle, "Contents/Resources/Demo/手册/潮位观测表.pdf"),
    "--out",
    picture,
  ],
  { stdio: "ignore" },
);
const officeMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const body = Buffer.from("潮标采用北堤基准。\n值班人须二次核对。\n");
const bodies = {
  DocFiction: body,
  SheetFiction: Buffer.from("站点\t读数\n北堤\t1.38\n"),
  SlidesFiction: Buffer.from("虚构观测培训提纲"),
  PdfFiction: pdf,
  PictureFiction: await readFile(picture),
  OfficeFiction: execFileSync(
    "/usr/bin/textutil",
    ["-format", "txt", "-fontsize", "20", "-convert", "docx", "-stdin", "-stdout"],
    { input: "TIDE WATCH 42\n虚构值班手册\n交班前复核潮位。" },
  ),
};
let quota = false,
  downloads = 0,
  nextPages = 0;
const mistakes = [];
function item(id, name, mimeType, parent) {
  const f = {
    id,
    name,
    mimeType,
    parents: [parent],
    createdTime: "2026-01-05T00:00:00Z",
    modifiedTime: "2026-01-06T00:00:00Z",
    webViewLink: `https://drive.google.com/open?id=${id}`,
  };
  if (formats[mimeType])
    f.exportLinks = Object.fromEntries(
      formats[mimeType].map((t) => [t, `https://www.googleapis.com/fixture/export/${id}`]),
    );
  if (bodies[id] && !formats[mimeType]) {
    f.size = String(bodies[id].length);
    f.md5Checksum = createHash("md5").update(bodies[id]).digest("hex");
  }
  return f;
}
const docs = [
  item("StationFiction", "虚构北堤", folder, "RootFiction"),
  item("RootDocFiction", "根目录原生文档", doc, "RootFiction"),
  item("DocFiction", "交接约定", doc, "StationFiction"),
  item("SheetFiction", "读数", sheet, "StationFiction"),
  item("SlidesFiction", "观测培训", slides, "StationFiction"),
  item("PdfFiction", "潮位表.pdf", "application/pdf", "StationFiction"),
  item("PictureFiction", "现场照片.png", "image/png", "StationFiction"),
  item("OfficeFiction", "值班手册.docx", officeMime, "StationFiction"),
];
const key = join(temp, "fixture.key"),
  cert = join(temp, "fixture.pem"),
  conf = join(temp, "tls.cnf");
const names = ["www.googleapis.com", "oauth2.googleapis.com", "accounts.google.com"];
await writeFile(
  conf,
  [
    "[req]",
    "distinguished_name=dn",
    "x509_extensions=ext",
    "prompt=no",
    "[dn]",
    "CN=www.googleapis.com",
    "[ext]",
    "basicConstraints=critical,CA:TRUE",
    `subjectAltName=${names.map((n) => `DNS:${n}`).join(",")}`,
    "",
  ].join("\n"),
);
execFileSync(
  "/usr/bin/openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-keyout",
    key,
    "-out",
    cert,
    "-config",
    conf,
  ],
  { stdio: "ignore" },
);
const fixture = https.createServer(
  { key: await readFile(key), cert: await readFile(cert) },
  (req, res) => {
    const u = new URL(req.url, "https://www.googleapis.com"),
      p = u.pathname;
    const json = (obj, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    if (req.method === "POST" && ["/token", "/oauth2/v4/token", "/o/oauth2/token"].includes(p)) {
      return json({
        access_token: "fixture-only",
        refresh_token: "test-refresh",
        expires_in: 3600,
        token_type: "Bearer",
      });
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      mistakes.push(`${req.method} ${p}`);
      return json({}, 405);
    }
    if (quota)
      return json(
        {
          error: {
            code: 403,
            message: "Fixture quota",
            errors: [
              { reason: "rateLimitExceeded", message: "Fixture quota", domain: "usageLimits" },
            ],
          },
        },
        403,
      );
    if (p === "/drive/v3/about")
      return json({ exportFormats: formats, importFormats: {}, user: { displayName: "Fixture" } });
    if (p === "/drive/v3/files") {
      const q = u.searchParams.get("q") || "";
      const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
      const rows = docs.filter(
        (f) =>
          parents.includes(f.parents[0]) &&
          (!q.includes(`mimeType = '${folder}'`) ||
            q.includes("mimeType !=") ||
            f.mimeType === folder),
      );
      if (u.searchParams.get("pageToken") === "next") {
        nextPages++;
        return json({ files: rows.slice(2) });
      }
      return json(
        rows.length > 2 ? { files: rows.slice(0, 2), nextPageToken: "next" } : { files: rows },
      );
    }
    const id = p.split("/").at(-1);
    if (p === "/drive/v3/files/root")
      return json({ id: "RootFiction", mimeType: folder, name: "根" });
    if (p.startsWith("/fixture/export/") || u.searchParams.get("alt") === "media") {
      const data = bodies[id];
      if (!data) return json({}, 404);
      const mime = docs.find((f) => f.id === id)?.mimeType;
      if (req.method === "GET") downloads++;
      res.writeHead(200, {
        "content-length": data.length,
        "content-type": formats[mime] ? "text/plain" : (mime ?? "application/octet-stream"),
      });
      res.end(data);
      return;
    }
    if (p.startsWith("/drive/v3/files/")) {
      const f = docs.find((f) => f.id === id);
      return json(f ?? {}, f ? 200 : 404);
    }
    mistakes.push(`${req.method} ${p}`);
    return json({}, 404);
  },
);
// This fixture only answers local test traffic for the three names above. It never forwards a request.
const local = http.createServer();
local.on("connect", (request, socket, head) => {
  if (!names.some((n) => request.url === `${n}:443`)) {
    mistakes.push("unexpected fixture host");
    socket.destroy();
    return;
  }
  socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
  if (head.length) socket.unshift(head);
  fixture.emit("connection", socket);
});
local.listen(0, "127.0.0.1");
await once(local, "listening");
const proxy = `http://127.0.0.1:${local.address().port}`;
const cfg = join(temp, "remote.conf");
await writeFile(
  cfg,
  '[TidalFixture]\ntype = drive\nroot_folder_id = RootFiction\ntoken = {"access_token":"fixture-only","token_type":"Bearer","expiry":"2099-01-01T00:00:00Z"}\n',
  { mode: 0o600 },
);
const env = {
  RCLONE_CONFIG: cfg,
  RCLONE_CA_CERT: cert,
  HTTPS_PROXY: proxy,
  HTTP_PROXY: proxy,
  NO_PROXY: "127.0.0.1,localhost",
  RCLONE_DRIVE_PACER_MIN_SLEEP: "1ms",
};
const managedFolder = join(temp, "state/drive-accounts");
let rpc = testBridge(bundle, temp, env);
try {
  const [acct] = await rpc.call("drive-accounts");
  assert.equal(acct.name, "TidalFixture");
  assert.deepEqual(await rpc.call("drive-folders", { account: acct, parent: "root" }), [
    { id: "StationFiction", name: "虚构北堤" },
  ]);
  const source = await rpc.call("drive-add", {
    name: "虚构云端",
    cloud: { account: acct, rootId: "root", parent: "root", folder: "StationFiction" },
  });
  const all = await rpc.call("list", { sid: source });
  assert.equal(all.total, 6);
  assert.equal(downloads, 0);
  assert(nextPages > 0);
  const rootSource = await rpc.call("drive-add", {
    name: "虚构根",
    cloud: { account: acct, rootId: "root", folder: "root" },
  });
  assert.equal(
    (await rpc.call("list", { sid: rootSource, kind: "gdoc", query: "根目录原生文档" })).total,
    1,
  );
  await rpc.call("remove", { sid: rootSource });
  let evidence;
  for (const row of all.rows) {
    const before = downloads;
    assert.equal((await rpc.call("detail", { id: row.id })).file, null);
    assert.equal(downloads, before);
    await rpc.call("drive-read", { id: row.id });
    const d = await rpc.call("detail", { id: row.id });
    assert.equal(d.meta.contentLoaded, true);
    assert(d.meta.contentHash);
    if (row.kind === "gdoc") {
      assert.match(d.body, /北堤基准/);
      evidence = d;
    }
    if (row.kind === "gsheet") {
      assert.match(d.body, /北堤\t1.38/);
      assert.match(d.item.warning, /首张工作表/);
    }
    if (row.kind === "gslides") assert.match(d.body, /培训提纲/);
    if (row.kind === "pdf") {
      assert.equal((await readFile(d.file)).compare(pdf), 0);
      assert.match(d.body, /现场校对记录/);
    }
    if (row.kind === "image" || row.kind === "office") {
      assert.deepEqual(await readFile(d.file), bodies[d.meta.driveID]);
      assert.equal(d.body, "");
    }
  }
  assert(downloads >= 6);
  const note = await rpc.call("context-note", {
    id: evidence.item.id,
    sourceID: source,
    stamp: evidence.stamp,
    recordID: randomUUID(),
    title: "交接依据",
    conclusion: "下次沿用同一基准。",
    excerpt: "潮标采用北堤基准。",
  });
  assert.match(note, /sensitivity: private/);
  assert.match(note, /https:\/\/drive.google.com\/open\?id=DocFiction/);
  const cli = new URL("../../../packages/cli/bin/contextland.js", import.meta.url);
  const knowledge = join(temp, "fictional-workspace");
  const runCLI = (args) =>
    execFileSync(process.execPath, [fileURLToPath(cli), ...args], {
      env: {
        ...process.env,
        CONTEXTLAND_HOME: join(temp, "cli-registry"),
        CONTEXTLAND_WORKSPACE: knowledge,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: join(temp, "fictional.gitconfig"),
      },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  runCLI(["init", knowledge]);
  await writeFile(join(knowledge, "records", "review.md"), note);
  const id = note.match(/^id: (rec_[^\s]+)$/m)[1];
  assert.match(runCLI(["--workspace", knowledge, "search", "下次沿用", "--json"]), new RegExp(id));
  assert.match(runCLI(["--workspace", knowledge, "get", id, "--json"]), /DocFiction/);
  console.log(
    "PASS · exported evidence record is searchable and readable by ID with the ContextLand CLI",
  );
  quota = true;
  assert.match((await rpc.call("refresh", { sid: source })).error, /配额/);
  assert.equal((await rpc.call("list", { query: "北堤基准" })).total, 1);
  quota = false;
  await rpc.close();
  rpc = testBridge(bundle, temp, env);
  assert.equal((await rpc.call("list", { query: "北堤基准" })).total, 1);
  await rpc.call("remove", { sid: source });
  const mount = join(temp, "Library/CloudStorage/GoogleDrive-TidalFixture/观测");
  await mkdir(mount, { recursive: true });
  await writeFile(
    join(mount, "原文.gdoc"),
    '{"url":"https://docs.google.com/document/d/DeskDocFiction/edit"}',
  );
  await writeFile(join(mount, "摘记.txt"), "山风观测纪要");
  execFileSync("/usr/bin/xattr", [
    "-w",
    "user.drive.id",
    "DeskTxtFiction",
    join(mount, "摘记.txt"),
  ]);
  const mounts = await rpc.call("drive-mounts");
  assert.equal(mounts.length, 1);
  const desk = await rpc.call("add", { path: mount });
  const found = await rpc.call("list", { sid: desk, query: "山风观测" });
  assert.equal(found.total, 1);
  const linked = await rpc.call("detail", { id: found.rows[0].id });
  assert.equal(linked.meta.webURL, "https://drive.google.com/open?id=DeskTxtFiction");
  assert.equal((await rpc.call("list", { kind: "gdoc", sid: desk })).total, 1);
  console.log(
    "PASS · packaged Drive client, scoped pagination, Docs/Sheets/Slides exports, PDF, original links, offline cache, native desktop discovery and metadata",
  );
  // Exercise OAuth with an isolated key provider and a fictional token endpoint response.
  await rpc.close();
  const helpers = join(temp, "test-helpers");
  await mkdir(helpers);
  await symlink(join(bundle, "Contents/Helpers/rclone"), join(helpers, "rclone"));
  await writeFile(
    join(helpers, "contextland-drive-key"),
    "#!/bin/sh\necho fictional-test-encryption-secret\n",
    { mode: 0o700 },
  );
  rpc = testBridge(bundle, temp, env, join(helpers, "pdf-text"));
  const custom = join(temp, "oauth.json");
  await writeFile(
    custom,
    JSON.stringify({
      installed: {
        client_id: "fictional.apps.googleusercontent.com",
        client_secret: "fictional-secret",
      },
    }),
  );
  for (const mode of ["cancel", "built-in", "custom"]) {
    const job = rpc.call("drive-login", mode === "custom" ? { clientFile: custom } : {}).then(
      (a) => ({ a }),
      (e) => ({ e }),
    );
    let login = "";
    for (let i = 0; i < 100 && !login; i++) {
      await delay(100);
      login = await rpc.call("drive-auth-url");
    }
    if (!login) {
      await rpc.call("drive-cancel");
      const failed = await job;
      throw Error(`OAuth preparation failed: ${failed.e?.message ?? "no URL"}`);
    }
    const res = await fetch(login, { redirect: "manual" });
    assert([302, 307].includes(res.status));
    const consent = new URL(res.headers.get("location"));
    assert.equal(consent.hostname, "accounts.google.com");
    assert.equal(
      consent.searchParams.get("scope"),
      "https://www.googleapis.com/auth/drive.readonly",
    );
    if (mode === "custom")
      assert.equal(consent.searchParams.get("client_id"), "fictional.apps.googleusercontent.com");
    if (mode === "cancel") {
      await rpc.call("drive-cancel");
      assert.match((await job).e.message, /取消/);
    } else {
      const callback = new URL(consent.searchParams.get("redirect_uri"));
      assert.equal(callback.hostname, "127.0.0.1");
      callback.searchParams.set("state", consent.searchParams.get("state"));
      callback.searchParams.set("code", "fictional-test-code");
      await fetch(callback, { redirect: "manual" });
      const granted = await job;
      if (granted.e) throw granted.e;
      assert(granted.a.managed);
      const encrypted = await readFile(join(managedFolder, `${granted.a.name}.conf`), "utf8");
      assert.match(encrypted, /RCLONE_ENCRYPT_V0:/);
      assert(!encrypted.includes("test-refresh"));
      assert((await rpc.call("drive-accounts")).some((a) => a.name === granted.a.name));
      await rpc.call("drive-forget", granted.a);
    }
    assert.deepEqual(await readdir(managedFolder), []);
  }
  console.log(
    "PASS · packaged read-only OAuth redirects, cancel, built-in/custom clients and encrypted local config using a fictional grant",
  );
  if (process.argv[3]) {
    const args = [bundle, ...(process.argv[4] ? [resolve(process.argv[4])] : [])];
    const { stdout } = await promisify(execFile)(resolve(process.argv[3]), args, {
      env: { ...process.env, ...env, CONTEXTLAND_WINDOW_FIXTURE: "1" },
      timeout: 160000,
    });
    process.stdout.write(stdout);
  }
  assert.deepEqual(mistakes, []);
} finally {
  await rpc.close();
  local.close();
  await rm(temp, { recursive: true, force: true });
}

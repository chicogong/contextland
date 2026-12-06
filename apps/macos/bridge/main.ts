import { mkdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import lockfile from "proper-lockfile";
import { BrowserService } from "./service.js";

const send = (value: unknown) => process.stdout.write(`${JSON.stringify(value)}\n`);
async function main() {
  const [home, pdfTool] = process.argv.slice(2);
  if (!home || !pdfTool) throw new Error("缺少资料库或 PDF 工具路径。");
  process.umask(0o077);
  await mkdir(home, { recursive: true, mode: 0o700 });
  const release = await lockfile.lock(home, {
    lockfilePath: `${home}/browser.lock`,
    stale: 12000,
    retries: { retries: 8, minTimeout: 100, maxTimeout: 500 },
  });
  try {
    const service = await BrowserService.open(home, pdfTool, () =>
      send({ jsonrpc: "2.0", method: "changed" }),
    );
    const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
    const pending = new Set<Promise<void>>();
    for await (const line of input) {
      let id: unknown = null;
      try {
        const request = JSON.parse(line);
        id = request.id;
        if (
          request.jsonrpc !== "2.0" ||
          typeof id !== "number" ||
          typeof request.method !== "string"
        )
          throw new Error("本地请求格式无效。");
        const job = service.call(request.method, request.params || {}).then(
          (result) => {
            send({ jsonrpc: "2.0", id, result });
          },
          (error) => {
            send({
              jsonrpc: "2.0",
              id,
              error: {
                code: -32000,
                message: error instanceof Error ? error.message : String(error),
              },
            });
          },
        );
        pending.add(job);
        void job.finally(() => pending.delete(job));
      } catch (error) {
        send({ jsonrpc: "2.0", id, error: { code: -32600, message: String(error) } });
      }
    }
    service.stopLogin();
    await Promise.allSettled(pending);
    await service.close();
  } finally {
    await release();
  }
}
main().catch((error) => {
  process.stderr.write(`${String(error.message || error)}\n`);
  process.exitCode = 1;
});

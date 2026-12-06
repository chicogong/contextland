import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
export function testBridge(
  bundle,
  temp,
  overrides = {},
  pdfTool = join(bundle, "Contents/Helpers/pdf-text"),
) {
  const helper = join(bundle, "Contents/Helpers");
  const resources = join(bundle, "Contents/Resources");
  const state = join(temp, "state");
  const child = spawn(
    join(helper, "node"),
    ["--disable-warning=ExperimentalWarning", join(resources, "browser.cjs"), state, pdfTool],
    {
      cwd: temp,
      env: {
        PATH: "/usr/bin:/bin",
        HOME: temp,
        CONTEXTLAND_HOME: join(temp, "registry"),
        LANG: "en_US.UTF-8",
        ...overrides,
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const pending = new Map();
  let next = 0;
  const closed = once(child, "close");
  createInterface({ input: child.stdout }).on("line", (line) => {
    const r = JSON.parse(line);
    if (!("id" in r)) return;
    const waiter = pending.get(r.id);
    if (waiter) {
      pending.delete(r.id);
      clearTimeout(waiter.timer);
      if (r.error) waiter.reject(Error(r.error.message));
      else waiter.resolve(r.result);
    }
  });
  child.on("close", (code) => {
    for (const w of pending.values()) {
      clearTimeout(w.timer);
      w.reject(Error(`Worker exited: ${code}`));
    }
    pending.clear();
  });
  return {
    call(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++next;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(Error(`Timed out: ${method}`));
        }, 180000);
        pending.set(id, { resolve, reject, timer });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    },
    async close() {
      child.stdin.end();
      const [code] = await closed;
      assert.equal(code, 0);
    },
  };
}

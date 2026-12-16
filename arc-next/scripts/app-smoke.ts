// Real app check: npm run build && npm run smoke [path/to/Arc Next.app/Contents/MacOS/Arc Next]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "@playwright/test";

const root = new URL("..", import.meta.url).pathname;
const packaged = process.argv[2];
const dataDir = mkdtempSync(join(tmpdir(), "arc-next-smoke-"));
const descendants = (pid: number): number[] => {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number) as [number, number]);
  const walk = (p: number): number[] => rows.filter(([, parent]) => parent === p).flatMap(([child]) => [child, ...walk(child)]);
  return [pid, ...walk(pid)];
};
const alive = (pids: number[]) => pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });
const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== "ELECTRON_RUN_AS_NODE")) as Record<string, string>;

try {
  for (const round of [1, 2]) {
    const t0 = Date.now();
    const app = await _electron.launch({ ...(packaged ? { executablePath: packaged } : { args: [root] }), env: { ...env, ARC_NEXT_DATA_DIR: dataDir } });
    const page = await app.firstWindow();
    await page.getByText("数据库已拦截").waitFor({ timeout: 15_000 });
    const readyMs = Date.now() - t0;
    const reply = await page.evaluate(() => window.arc.request("engine.status", {}));
    assert.ok(reply.ok);
    const status = reply.value;
    assert.equal(status.guardsActive, true);
    assert.equal(status.skills, 21);
    assert.equal(await page.evaluate(() => typeof (globalThis as { require?: unknown }).require), "undefined");
    for (const [method, input] of [["no.such", {}], ["constructor", {}], ["engine.status", { extra: 1 }]] as const) {
      const refused = await page.evaluate(([m, i]) => window.arc.request(m as never, i as never), [method, input] as const) as { ok: boolean; error?: { code: string } };
      assert.equal(refused.error?.code, "INVALID");
    }
    const pids = descendants(app.process().pid!);
    const ports = (() => { try { return execFileSync("lsof", ["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-p", pids.join(",")], { encoding: "utf8" }); } catch { return ""; } })()
      .split("\n").slice(1).filter(Boolean);
    if (process.env.ARC_SMOKE_SHOT && round === 1) await page.screenshot({ path: process.env.ARC_SMOKE_SHOT });
    await app.close();
    await new Promise((r) => setTimeout(r, 1000));
    assert.deepEqual(alive(pids), [], "processes left behind");
    console.log(JSON.stringify({ round, readyMs, processes: pids.length, listening: ports, sqlite: status.sqlite, node: status.node }));
  }
  console.log("smoke ok");
} finally { rmSync(dataDir, { recursive: true, force: true }); }

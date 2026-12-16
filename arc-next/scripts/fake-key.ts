// npm run build && node scripts/fake-key.ts [deepseek|gemini]
// The real service with an invented key: proves the saved key is decrypted, sent, refused and reported, and that nothing is charged.
// Never uses a real key: the data directory is temporary and the keychain is a mock.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron } from "@playwright/test";

const provider = process.argv[2] === "gemini" ? "gemini" : "deepseek", backend = provider === "gemini" ? "gemini-3.5-flash-lite" : "deepseek-flash";
const dataDir = mkdtempSync(join(tmpdir(), "arc-next-fake-key-")), key = "fake-key-for-smoke-0123456789";
const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== "ELECTRON_RUN_AS_NODE" && k !== "ARC_NEXT_SCRIPTED")) as Record<string, string>;
try {
  const app = await _electron.launch({ args: [new URL("..", import.meta.url).pathname, "--use-mock-keychain"], env: { ...env, ARC_NEXT_DATA_DIR: dataDir } });
  const page = await app.firstWindow();
  await page.waitForFunction(() => typeof window.arc?.request === "function");
  const result = await page.evaluate(async ({ provider, backend, key }) => {
    const must = async (m: string, i: unknown): Promise<any> => { const r = await window.arc.request(m as never, i as never) as any; if (!r.ok) throw new Error(`${m}: ${r.error.message}`); return r.value; };
    await must("keys.set", { provider, key });
    const s = await must("settings.get", {}), before = await must("engine.status", {}), choice = { backend, effort: "low" };
    await must("settings.set", { ...s, stages: { ...s.stages, "foundation.frame": choice, "foundation.cast": choice } });
    const { id: bookId } = await must("books.create", { title: "假 key" });
    const { id: jobId } = await must("jobs.start", { bookId, spec: { kind: "foundation", premise: "测试用的假前提", chapters: 10 } });
    for (let i = 0; ; i++) { const d = await must("jobs.get", { jobId }); if (d.job.status !== "running" || i > 600) return { job: d.job, calls: d.calls, before, after: await must("engine.status", {}) }; await new Promise((r) => setTimeout(r, 100)); }
  }, { provider, backend, key });
  await app.close();
  console.log(JSON.stringify({ status: result.job.status, error: result.job.error, calls: result.calls }, null, 1));
  assert.equal(result.job.status, "failed");
  assert.equal(result.job.apiCny, 0);
  assert.deepEqual([result.after.apiSpend.totalCny, result.after.quota.used], [result.before.apiSpend.totalCny, result.before.quota.used], "neither ledger may move");
  assert.ok(!JSON.stringify(result).includes(key));
  console.log("fake key ok");
} finally { rmSync(dataDir, { recursive: true, force: true }); }

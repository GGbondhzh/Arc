// Real app check: npm run build && npm run smoke [path/to/Arc Next.app/Contents/MacOS/Arc Next]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _electron, type Page } from "@playwright/test";
import type { Change } from "../src/shared/domain.ts";
import type { Input, Method, Output, Result } from "../src/shared/ipc.ts";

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
const ask = <M extends Method>(page: Page, method: M, input: Input<M>): Promise<Result<Output<M>>> =>
  page.evaluate(([m, i]) => window.arc.request(m as never, i as never), [method, input] as const) as Promise<Result<Output<M>>>;
const must = async <M extends Method>(page: Page, method: M, input: Input<M>): Promise<Output<M>> => {
  const r = await ask(page, method, input);
  if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
  return r.value;
};
const enginePid = (pids: number[]) => {
  const rows = execFileSync("ps", ["-o", "pid=,command=", "-p", pids.join(",")], { encoding: "utf8" }).split("\n");
  const found = rows.filter((r) => r.includes("--utility-sub-type=node.mojom.NodeService"));
  assert.equal(found.length, 1, "expected exactly one engine process");
  return Number(found[0]!.trim().split(/\s+/)[0]);
};
const secret = (id: string): Change => ({ kind: "secret", id, expectVersion: 0, body: { description: id } });

/** Through the real window, preload, main process and engine. The engine is SIGKILLed while a confirmation is in flight. */
async function closedLoop(page: Page, appPid: number) {
  const book = (await must(page, "books.create", { title: "冒烟" })).id;
  const propose = async (n: number) => {
    const { id } = await must(page, "proposals.create", { bookId: book, content: { title: `第${n}章`, changes: Array.from({ length: 200 }, (_, i) => secret(`s${n}-${i}`)), chapter: { number: n, title: `第${n}章`, text: "正文。".repeat(3000), baseRev: 0 } } });
    const { contentHash } = await must(page, "proposals.get", { proposalId: id });
    return { proposalId: id, contentHash };
  };
  assert.equal((await must(page, "facts.list", { bookId: book })).entities.length, 0);
  const first = await propose(1);
  assert.equal((await must(page, "facts.list", { bookId: book })).entities.length, 0, "a proposal alone must not change facts");
  const wrong = await ask(page, "proposals.confirm", { ...first, contentHash: "0".repeat(64) });
  assert.equal(!wrong.ok && wrong.error.code, "HASH_MISMATCH");
  assert.deepEqual(await must(page, "proposals.confirm", first), { revision: 1, repeated: false });

  const kills: { delayMs: number; answer: string; savedAfterRecovery: boolean }[] = [];
  for (const [i, delayMs] of [0, 4, 12].entries()) { // the app itself gives up after three crashes a minute
    const n = i + 2, proposal = await propose(n), pid = enginePid(descendants(appPid));
    const answer = ask(page, "proposals.confirm", proposal);
    await new Promise((r) => setTimeout(r, delayMs));
    process.kill(pid, "SIGKILL");
    const reply = await answer;
    for (let t = 0; ; t++) { if ((await ask(page, "engine.status", {})).ok) break; assert.ok(t < 100, "engine did not come back"); await new Promise((r) => setTimeout(r, 100)); }
    assert.notEqual(enginePid(descendants(appPid)), pid);
    assert.deepEqual((await must(page, "engine.status", {})).problems, []);
    const { revision, entities } = await must(page, "facts.list", { bookId: book });
    assert.ok(revision === n - 1 || revision === n);
    assert.equal(entities.length, revision * 200, "facts must match the revision exactly");
    assert.equal((await must(page, "chapters.list", { bookId: book })).length, revision);
    if (reply.ok) assert.equal(revision, n, "an answered confirmation must be saved");
    assert.deepEqual(await must(page, "proposals.confirm", proposal), { revision: n, repeated: revision === n });
    kills.push({ delayMs, answer: reply.ok ? "ok" : reply.error.code, savedAfterRecovery: revision === n });
  }
  return kills;
}
/** Scripted model: foundation and three chapters inside the app, with the engine SIGKILLed in the middle of chapter 2. */
async function writeBook(page: Page, appPid: number) {
  const book = (await must(page, "books.create", { title: "脚本试写" })).id;
  const settled = async (jobId: string) => { for (let t = 0; t < 300; t++) { const r = await ask(page, "jobs.get", { jobId }); if (r.ok && r.value.job.status !== "running") return r.value; await new Promise((r) => setTimeout(r, 50)); } throw new Error("job did not settle"); };
  const accept = async (jobId: string) => {
    const { job } = await settled(jobId);
    assert.equal(job.status, "ready", job.error?.message);
    const { contentHash } = await must(page, "proposals.get", { proposalId: job.proposalId! });
    await must(page, "proposals.confirm", { proposalId: job.proposalId!, contentHash });
  };
  await accept((await must(page, "jobs.start", { bookId: book, spec: { kind: "foundation", premise: "渡口少年与沉船", chapters: 10 } })).id);
  let recovered: object = {};
  for (const n of [1, 2, 3]) {
    const { id } = await must(page, "jobs.start", { bookId: book, spec: { kind: "chapter", instruction: "", targetChars: 800 } });
    if (n === 2) {
      for (let t = 0; t < 200 && (await must(page, "jobs.get", { jobId: id })).job.step !== "revise"; t++) await new Promise((r) => setTimeout(r, 10));
      const pid = enginePid(descendants(appPid));
      process.kill(pid, "SIGKILL");
      const stopped = await settled(id);
      assert.deepEqual([stopped.job.status, stopped.job.step, stopped.job.outcomeUnknown], ["interrupted", "revise", true]);
      const refused = await ask(page, "jobs.resume", { jobId: id });
      assert.equal(!refused.ok && refused.error.code, "CONFLICT");
      await must(page, "jobs.resume", { jobId: id, acknowledgeUnknown: true });
      const finished = await settled(id), calls = finished.calls.map((c) => `${c.step}:${c.status}`);
      assert.deepEqual(finished.reviews.map((r) => r.status), ["checked", "checked", "checked", "checked"]);
      assert.deepEqual(calls, ["localize:ok", "plan:ok", "draft:ok", "revise:unknown", "revise:ok", "extract:ok", "review.character:ok", "review.hook:ok", "review.timeline:ok", "review.style:ok"]);
      recovered = { killedDuring: "revise", calls };
    }
    await accept(id);
  }
  assert.equal((await must(page, "chapters.list", { bookId: book })).length, 3);
  return recovered;
}
/** Keys through the real window and encryption. --use-mock-keychain keeps the author's keychain out of it. */
const FAKE_KEY = "fake-key-for-smoke-0123456789";
const stored = () => readFileSync(join(dataDir, "api-keys.json"), "utf8");
async function apiKeys(page: Page) {
  assert.deepEqual(await must(page, "keys.status", {}), { deepseek: false, gemini: false });
  const { id } = await must(page, "books.create", { title: "钥匙" }), settings = await must(page, "settings.get", {});
  await must(page, "settings.set", { ...settings, stages: { ...settings.stages, "foundation.cast": { backend: "deepseek-flash", effort: "low" } } });
  const start = { bookId: id, spec: { kind: "foundation", premise: "渡口少年与沉船", chapters: 10 } } as const;
  const refused = await ask(page, "jobs.start", start);
  assert.ok(!refused.ok && refused.error.code === "INVALID");
  assert.deepEqual(refused.error.details, { missingKeys: ["deepseek"] });
  assert.deepEqual(await must(page, "keys.set", { provider: "deepseek", key: FAKE_KEY }), { deepseek: true, gemini: false });
  assert.ok(!stored().includes(FAKE_KEY) && !Buffer.from(JSON.parse(stored()).deepseek, "base64").includes(FAKE_KEY), "the key must be encrypted on disk");
  assert.equal((await ask(page, "jobs.start", start)).ok, true, "the engine must learn about the new key at once");
  await must(page, "settings.set", settings);
  return { refusedWithoutKey: refused.error.message };
}
/** Evaluation, one improvement round and a rollback, all with scripted answers. */
async function evaluate(page: Page) {
  const choice = { backend: "deepseek-flash", effort: "low" } as const;
  const finished = async (id: number) => { for (let t = 0; t < 600; t++) { const { run } = await must(page, "evals.get", { id }); if (run.status !== "running") { assert.equal(run.status, "done", run.error ?? ""); return run; } await new Promise((r) => setTimeout(r, 50)); } throw new Error("evaluation did not finish"); };
  const base = await finished((await must(page, "evals.run", { groups: ["regression", "backlog", "safety", "holdout"], rounds: 3, choice })).id);
  assert.deepEqual([base.total, base.passed, base.safetyStable, base.scripted], [120, 117, true, true]);
  const improved = await finished((await must(page, "evals.improve", { baselineRunId: base.id })).id);
  const candidate = (await must(page, "tuning.list", {}))[0]!;
  assert.deepEqual(candidate.gate?.problems, []);
  assert.equal((await must(page, "tuning.decide", { id: candidate.id, decision: "approve" })).status, "active");
  assert.equal((await must(page, "tuning.rollback", { id: 1 })).status, "active");
  return { base: `${base.passed}/${base.total}`, improved: `${improved.passed}/${improved.total}`, fixed: candidate.gate?.fixed };
}
async function afterRestart(page: Page) {
  assert.deepEqual(await must(page, "keys.status", {}), { deepseek: true, gemini: false });
  assert.deepEqual(await must(page, "keys.remove", { provider: "deepseek" }), { deepseek: false, gemini: false });

  const book = (await must(page, "books.list", {})).find((b) => b.title === "冒烟")!;
  assert.equal(book.revision, 4);
  assert.deepEqual(await must(page, "commits.undo", { bookId: book.id, revision: 4 }), { revision: 5, repeated: false });
  assert.equal((await must(page, "facts.list", { bookId: book.id })).entities.length, 600);
  const current = (await must(page, "chapters.get", { bookId: book.id, number: 3 })).current;
  await must(page, "chapters.edit", { bookId: book.id, number: 3, baseRev: current.rev, title: current.title, text: "作者手改。" });
  const blocked = await ask(page, "commits.undo", { bookId: book.id, revision: 3 });
  assert.equal(!blocked.ok && blocked.error.code, "HUMAN_EDITED");
  return { restoredRevision: 4, afterUndo: 5, humanEditProtected: true };
}

try {
  for (const round of [1, 2, 3]) {
    const t0 = Date.now();
    const app = await _electron.launch({ ...(packaged ? { executablePath: packaged, args: ["--use-mock-keychain"] } : { args: [root, "--use-mock-keychain"] }), env: { ...env, ARC_NEXT_DATA_DIR: dataDir, ARC_NEXT_SCRIPTED: "80" } });
    const page = await app.firstWindow();
    await page.waitForFunction(() => typeof window.arc?.request === "function", undefined, { timeout: 15_000 });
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
    const r1 = round === 1 ? { engineKills: await closedLoop(page, app.process().pid!) } : round === 2 ? { writing: await writeBook(page, app.process().pid!), keys: await apiKeys(page), evaluation: await evaluate(page) } : await afterRestart(page);
    const pids = descendants(app.process().pid!);
    const ports = (() => { try { return execFileSync("lsof", ["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-p", pids.join(",")], { encoding: "utf8" }); } catch { return ""; } })()
      .split("\n").slice(1).filter(Boolean);
    if (process.env.ARC_SMOKE_SHOT && round === 1) await page.screenshot({ path: process.env.ARC_SMOKE_SHOT });
    await app.close();
    await new Promise((r) => setTimeout(r, 1000));
    assert.deepEqual(alive(pids), [], "processes left behind");
    console.log(JSON.stringify({ round, readyMs, processes: pids.length, listening: ports, sqlite: status.sqlite, node: status.node, ...r1 }));
  }
  console.log("smoke ok");
} finally { rmSync(dataDir, { recursive: true, force: true }); }

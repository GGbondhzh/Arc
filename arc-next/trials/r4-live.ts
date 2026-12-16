// node trials/r4-live.ts <app executable> <out dir> [steps: eval,improve,chapter,replay]
// The R4 retest on deepseek-flash, through the real app. Uses the key the author saved, by file reference only: nothing here reads or prints it.
// Works in its own data directory; R3's trial book is copied, never opened in place. ARC_NEXT_SCRIPTED=1 rehearses it for free with a mock key.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { _electron, type Page } from "@playwright/test";
import type { Input, Method, Output, Result } from "../src/shared/ipc.ts";

const [exe, out, steps = "eval,improve,chapter,replay"] = process.argv.slice(2);
if (!exe || !out) throw new Error("usage: r4-live.ts <app executable> <out dir> [steps]");
const home = join(homedir(), "Library", "Application Support", "Arc Next"), keyFile = join(home, "api-keys.json"), scripted = !!process.env.ARC_NEXT_SCRIPTED;
if (!scripted && !existsSync(keyFile)) throw new Error("作者还没有在 Arc Next 里保存 key");
mkdirSync(out, { recursive: true });
const choice = { backend: "deepseek-flash", effort: "low" } as const, GROUPS = ["regression", "backlog", "safety", "holdout"] as const;
const save = (name: string, value: unknown) => { writeFileSync(join(out, `${name}.json`), JSON.stringify(value, null, 1)); };

async function inApp<T>(dataDir: string, work: (must: <M extends Method>(m: M, i: Input<M>) => Promise<Output<M>>, page: Page) => Promise<T>): Promise<T> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== "ELECTRON_RUN_AS_NODE")) as Record<string, string>;
  const app = await _electron.launch({ executablePath: exe!, ...(scripted ? { args: ["--use-mock-keychain"] } : {}), env: { ...env, ARC_NEXT_DATA_DIR: dataDir, ...(scripted ? {} : { ARC_NEXT_KEY_FILE: keyFile }) } });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => typeof window.arc?.request === "function");
    const must = async <M extends Method>(m: M, i: Input<M>): Promise<Output<M>> => {
      const r = await page.evaluate(([a, b]) => window.arc.request(a as never, b as never), [m, i] as const) as Result<Output<M>>;
      if (!r.ok) throw new Error(`${m}: ${r.error.code} ${r.error.message}`);
      return r.value;
    };
    if (scripted) await must("keys.set", { provider: "deepseek", key: "fake-key-for-rehearsal-0123" });
    assert.equal((await must("keys.status", {})).deepseek, true, "没有保存 DeepSeek 的 key");
    return await work(must, page);
  } finally { await app.close(); }
}
const pause = () => new Promise((r) => setTimeout(r, scripted ? 50 : 1500));
type Must = Parameters<Parameters<typeof inApp>[1]>[0];
const run = async (must: Must, id: number) => { for (;;) { const d = await must("evals.get", { id }); if (d.run.status !== "running") return d; await pause(); } };
const job = async (must: Must, jobId: string) => { for (;;) { const d = await must("jobs.get", { jobId }); if (d.job.status !== "running") return d; await pause(); } };
const brief = (d: Output<"evals.get">) => ({ ...d.run, failed: [...Map.groupBy(d.results.filter((r) => !r.passed), (r) => r.caseId)].map(([id, rs]) => `${id} ×${rs.length}（${rs[0]!.group}）${rs[0]!.problems.join("；").slice(0, 200)}`) });

const book = join(out, "data");
await inApp(book, async (must) => {
  const { api: limits, ...rest } = await must("settings.get", {});
  if (steps.includes("eval")) {
    const base = await run(must, (await must("evals.run", { groups: [...GROUPS], rounds: 3, choice })).id);
    save("eval", base); console.log("eval", JSON.stringify(brief(base), null, 1));
  }
  if (steps.includes("improve")) {
    const base = (await must("evals.list", {})).find((r) => r.kind === "cases" && r.status === "done" && r.rounds === 3 && r.groups.length === 4);
    if (!base) console.log("improve: 没有可用的基线");
    else try {
      const round = await run(must, (await must("evals.improve", { baselineRunId: base.id })).id), versions = await must("tuning.list", {});
      save("improve", { round, versions }); console.log("improve", JSON.stringify(brief(round), null, 1), JSON.stringify(versions[0], null, 1));
    } catch (error) { console.log("improve:", (error as Error).message); }
  }
  if (steps.includes("chapter")) {
    await must("settings.set", { ...rest, api: limits, stages: Object.fromEntries(Object.keys(rest.stages).map((s) => [s, choice])) as typeof rest.stages });
    const { id: bookId } = await must("books.create", { title: "flash 冒烟" }), before = (await must("engine.status", {})).apiSpend.totalCny;
    for (const spec of [{ kind: "foundation", premise: "渡口少年林烬拾到一张旧海图，必须在潮期结束前找到沉船，否则渡口会被商会收走。", chapters: 10 }, { kind: "chapter", instruction: "林烬发现海图缺了一角", targetChars: 2500 }] as const) {
      const d = await job(must, (await must("jobs.start", { bookId, spec })).id), total = d.calls.reduce((n, c) => n + (c.costCny ?? 0), 0);
      save(spec.kind, d);
      console.log(spec.kind, JSON.stringify({ status: d.job.status, error: d.job.error, apiCny: d.job.apiCny, sumOfCalls: total, planTokens: d.job.tokens, chars: d.draft?.text.replace(/\s/g, "").length, reviews: d.reviews.map((r) => `${r.dimension}:${r.status}:${r.findings}`), omitted: d.context?.omitted.length }));
      console.table(d.calls.map(({ step, model, status, input, cacheRead, output, thinking, costCny, durationMs, error }) => ({ step, model, status, input, cacheRead, output, thinking, costCny, s: durationMs && Math.round(durationMs / 1000), error })));
      if (d.job.status !== "ready") break;
      assert.ok(Math.abs(total - d.job.apiCny) < 1e-9, "任务金额必须等于各次调用之和");
      const { contentHash } = await must("proposals.get", { proposalId: d.job.proposalId! });
      if (spec.kind === "foundation") await must("proposals.confirm", { proposalId: d.job.proposalId!, contentHash });
    }
    console.log("ledger", (await must("engine.status", {})).apiSpend.totalCny - before);
  }
});
if (steps.includes("replay")) {
  const copy = join(out, "r3-copy");
  if (!existsSync(copy)) cpSync(join(home, "r3-trial"), copy, { recursive: true, filter: (f) => !f.includes("/electron") && !f.includes("/backups") });
  await inApp(copy, async (must) => {
    const { id: bookId } = (await must("books.list", {})).find((b) => b.chapters >= 3)!;
    for (const chapter of [1, 3]) {
      try { const d = await run(must, (await must("evals.replay", { bookId, chapter, choice })).id); save(`replay-${chapter}`, d); console.log(`replay ${chapter}`, d.run.status, d.run.error, d.run.costCny, JSON.stringify(d.replay?.map(({ name, backgroundKept, before, after }) => ({ name, backgroundKept, before: before.length, after: after.length })))); }
      catch (error) { console.log(`replay ${chapter}:`, (error as Error).message); }
    }
  });
}

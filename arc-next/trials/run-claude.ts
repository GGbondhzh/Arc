// node trials/run-claude.ts <schema|text|full|seq|par|repair> <count>     Real calls: spends subscription quota.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createClaudeCli, type ModelCall } from "../src/engine/models/claude-cli.ts";
import { ModelError, STOP_ALL } from "../src/engine/models/errors.ts";
import { Ledger } from "../src/engine/models/ledger.ts";
import { submitJson } from "../src/engine/models/submit.ts";
import { checkExtraction, checkReview, DIMENSIONS, EXTRACT_SYSTEM, Extraction, FLAWED, FULL, Review, reviewSystem, SCENE, sceneRecall } from "./tasks.ts";

const [arm = "", countText = "0"] = process.argv.slice(2);
const count = Number(countText);
if (!["schema", "text", "full", "seq", "par", "repair"].includes(arm) || !(count > 0)) throw new Error("usage: run-claude.ts <schema|text|full|seq|par|repair> <count>");
const ledger = new Ledger();
const out = new URL("./results/claude.jsonl", import.meta.url);
const cli = execFileSync("claude", ["--version"], { encoding: "utf8" }).trim();
const log = (row: object) => { appendFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), cli, arm, ...row })}\n`); console.log(JSON.stringify(row)); };
const started = Date.now();
let stop: string | undefined;

function metered(task: string): ModelCall {
  const base = createClaudeCli({ ledger });
  let n = 0;
  return async (request) => {
    const t0 = Date.now();
    const reply = await base(request);
    log({ type: "call", task, attempt: ++n, startedMs: t0 - started, wallMs: Date.now() - t0, apiMs: reply.durationMs, turns: reply.turns, model: reply.model, ...reply.usage });
    return reply;
  };
}
async function task(name: string, body: () => Promise<object>) {
  if (stop) return;
  const t0 = Date.now();
  try { const result = await body(); log({ type: "task", task: name, ok: true, wallMs: Date.now() - t0, ...result }); }
  catch (error) {
    const code = error instanceof ModelError ? error.code : "INTERNAL";
    log({ type: "task", task: name, ok: false, code, message: (error as Error).message.slice(0, 300), wallMs: Date.now() - t0 });
    if (STOP_ALL.has(code as never) || code === "INTERNAL") stop = code;
  }
}
/** A host rule the prompt never mentions, so the first answer fails and the repair path runs for real. */
const withHiddenRule = (base: (v: Extraction) => string[]) => (v: Extraction) => [
  ...base(v), ...(v.summary.events.startsWith("【第4章】") ? [] : ["summary.events 必须以“【第4章】”开头"]),
];
const extract = (i: number) => {
  const text = arm === "full" ? FULL : SCENE, name = `${arm}-${i}`;
  return task(name, async () => {
    const r = await submitJson(metered(name), { purpose: `r0-${arm}`, system: EXTRACT_SYSTEM, prompt: `第 4 章正文：\n${text}`, maxOutputTokens: 12_000 },
      { schema: Extraction, mode: arm === "text" ? "text" : "schema", check: arm === "repair" ? withHiddenRule(checkExtraction(text)) : checkExtraction(text) });
    return { attempts: r.attempts, tokens: r.tokens, problems: r.problems, ops: r.value.ops.length, uses: r.value.itemUses.length, reveals: r.value.reveals.length, ...(arm === "full" ? {} : { recall: sceneRecall(r.value) }) };
  });
};
const review = (i: number, dimension: keyof typeof DIMENSIONS) => {
  const name = `${arm}-${i}-${dimension}`, d = DIMENSIONS[dimension];
  return task(name, async () => {
    const r = await submitJson(metered(name), { purpose: `r0-${arm}`, system: reviewSystem(d.ask), prompt: `正文：\n${FLAWED}`, maxOutputTokens: 8_000 }, { schema: Review, mode: "schema", check: checkReview(FLAWED) });
    return { attempts: r.attempts, tokens: r.tokens, problems: r.problems, findings: r.value.findings.length, caught: r.value.findings.some((f) => d.hit.test(f.claim + f.quote)) };
  });
};
const dimensions = Object.keys(DIMENSIONS) as Array<keyof typeof DIMENSIONS>;
for (let i = 1; i <= count && !stop; i++) {
  if (arm === "seq") for (const d of dimensions) await review(i, d);
  else if (arm === "par") {
    const t0 = Date.now();
    let peakRssMb = 0;
    const sampler = setInterval(() => {
      try {
        const rows = execFileSync("ps", ["-axo", "ppid=,rss="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
        peakRssMb = Math.max(peakRssMb, Math.round(rows.filter(([ppid]) => ppid === process.pid).reduce((s, [, rss]) => s + rss!, 0) / 1024));
      } catch { /* sampling is best effort */ }
    }, 500);
    await Promise.all(dimensions.map((d) => review(i, d)));
    clearInterval(sampler);
    log({ type: "wave", wave: i, wallMs: Date.now() - t0, peakRssMb });
  } else await extract(i);
}
console.log(stop ? `STOPPED: ${stop}` : "done", `ledger ${ledger.used()} used, ${ledger.remaining()} left`);
ledger.close();
if (stop) process.exitCode = 1;

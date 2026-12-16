// node trials/summarize.ts     Recomputes every number used in R0_REPORT from the raw results.
import { readFileSync } from "node:fs";
import { estimateTokens } from "../src/engine/models/ledger.ts";
import { z } from "zod";
import { CLAUDE_FIXED_INPUT } from "../src/engine/models/claude-cli.ts";
import { EXTRACT_SYSTEM, Extraction, FULL, SCENE } from "./tasks.ts";

type Row = { type: string; arm: string; task: string; ok?: boolean; attempt?: number; attempts?: number; wallMs: number; tokens?: number; input: number; output: number; cacheWrite: number; cacheRead: number; turns: number; peakRssMb?: number; caught?: boolean; ops?: number; recall?: Record<string, boolean>; problems?: string[] };
const rows = readFileSync(new URL("./results/claude.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Row);
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]!; };
const range = (xs: number[]) => `${Math.min(...xs)}–${Math.max(...xs)}，中位 ${q(xs, 0.5)}`;
for (const arm of ["schema", "text", "full", "seq", "par", "repair"]) {
  const tasks = rows.filter((r) => r.arm === arm && r.type === "task"), calls = rows.filter((r) => r.arm === arm && r.type === "call");
  console.log(`\n## ${arm}`);
  console.log(`任务 ${tasks.filter((t) => t.ok).length}/${tasks.length} 成功；一次通过 ${tasks.filter((t) => t.attempts === 1).length}；调用 ${calls.length}`);
  console.log(`调用墙钟 ms ${range(calls.map((c) => c.wallMs))}`);
  console.log(`每次调用 token ${range(calls.map((c) => c.input + c.output + c.cacheWrite + c.cacheRead))}；输出 ${range(calls.map((c) => c.output))}；合计 ${calls.reduce((n, c) => n + c.input + c.output + c.cacheWrite + c.cacheRead, 0)}`);
  console.log(`CLI 轮数 ${[...new Set(calls.map((c) => c.turns))].join(",")}`);
  if (tasks[0]?.ops !== undefined) console.log(`ops 数 ${range(tasks.map((t) => t.ops!))}`);
  if (tasks[0]?.recall) console.log(`关键事实召回 ${tasks.filter((t) => Object.values(t.recall!).every(Boolean)).length}/${tasks.length}`);
  if (tasks[0]?.caught !== undefined) console.log(`埋错命中（关键词判定）${tasks.filter((t) => t.caught).length}/${tasks.length}`);
}
const waves = rows.filter((r) => r.type === "wave");
console.log(`\n并发每轮 ms ${range(waves.map((w) => w.wallMs))}；峰值内存 MB ${range(waves.map((w) => w.peakRssMb!))}；顺序四项合计 ms ${rows.filter((r) => r.arm === "seq" && r.type === "task").reduce((n, r) => n + r.wallMs, 0)}`);
const schema = JSON.stringify(z.toJSONSchema(Extraction, { target: "draft-7" }));
for (const [arm, text] of [["schema", SCENE], ["full", FULL]] as const) {
  const estimate = CLAUDE_FIXED_INPUT + estimateTokens(EXTRACT_SYSTEM) + estimateTokens(text) + estimateTokens(schema);
  console.log(`输入预估 ${arm}: ${estimate}，实际 ${range(rows.filter((r) => r.arm === arm && r.type === "call").map((c) => c.input + c.cacheWrite + c.cacheRead))}`);
}

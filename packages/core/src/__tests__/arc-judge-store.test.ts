import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LLMResponse } from "../llm/provider.js";
import { createLLMJudge, parseJudgeVerdict } from "../arc/eval/llm-judge.js";
import { consistencyCases } from "../arc/eval/cases.js";
import { recordRegressions, runConsistencyEval, type ArcJudge } from "../arc/eval/consistency.js";
import { ArcEvalStore } from "../arc/eval/store.js";
import { DEFAULT_TUNABLE_CONFIG, evaluatePatch } from "../arc/eval/rsi.js";
import type { ArcTextCompleter } from "../arc/llm-adapter.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true }))); });
const usage: LLMResponse["usage"] = { promptTokens: 200, completionTokens: 40, totalTokens: 240 };

function queued(replies: string[]): ArcTextCompleter {
  return async () => {
    const next = replies.shift();
    if (next === undefined) throw new Error("no reply");
    return { content: next, usage };
  };
}

describe("LLM judge (mock upstream)", () => {
  const cases = consistencyCases().slice(0, 2);

  it("parses a valid verdict, counts usage, and can veto", async () => {
    const tokens: number[] = [];
    const judge = createLLMJudge({
      complete: queued(['{"pass":true,"score":0.9,"rationale":"审计与草稿一致"}', '```json\n{"pass":false,"score":0.2,"rationale":"漏报"}\n```']),
      model: "mock-model", onUsage: (u) => tokens.push(u.input + u.output),
    });
    expect(judge.name).toBe("llm-judge:mock-model");
    const run = await runConsistencyEval(cases, { judge });
    expect(run.results.map((r) => [r.id, r.pass, r.judge?.score])).toEqual([["clean", true, 0.9], ["leak-text", false, 0.2]]);
    expect(run.judgeErrors).toEqual([]);
    expect(tokens).toEqual([240, 240]);
  });

  it("repairs invalid output once; if still invalid the case is a judge error, never a pass, and not pinned as a regression", async () => {
    const judge = createLLMJudge({ complete: queued(["好的，通过", '{"pass":"yes"}', '{"pass":true,"score":2,"rationale":"x"}', '{"pass":true,"score":1,"rationale":"修复后通过"}']) });
    const run = await runConsistencyEval(cases, { judge });
    expect(run.results[0]).toMatchObject({ id: "clean", assertionPass: true, pass: false, judge: { error: true, pass: false } });
    expect(run.results[0]!.judge!.rationale).toMatch(/ARC_JUDGE_OUTPUT_INVALID|judge output invalid/);
    expect(run.results[1]).toMatchObject({ id: "leak-text", pass: true, judge: { score: 1 } });
    expect(run.judgeErrors).toEqual(["clean"]);
    const dir = await mkdtemp(join(tmpdir(), "arc-judge-"));
    roots.push(dir);
    expect(await recordRegressions(join(dir, "r.json"), cases, run)).toEqual([]);
  });

  it("maps transport failures to judge errors with redacted text", async () => {
    const judge = createLLMJudge({ complete: async () => { throw Object.assign(new Error("429 Bearer sk-test-secret-12345"), { status: 429 }); } });
    const run = await runConsistencyEval(cases.slice(0, 1), { judge });
    expect(run.results[0]!.judge).toMatchObject({ error: true, pass: false });
    expect(run.results[0]!.judge!.rationale).not.toContain("sk-test-secret-12345");
  });

  it("validates verdict schema", () => {
    expect(parseJudgeVerdict('{"pass":true,"score":0.5,"rationale":"ok"}').ok).toBe(true);
    expect(parseJudgeVerdict('{"pass":true,"score":1.5,"rationale":"ok"}').ok).toBe(false);
    expect(parseJudgeVerdict('{"pass":true,"score":0.5,"rationale":"ok","extra":1}').ok).toBe(false);
  });

  it("a judge that throws for every case cannot raise the pass count", async () => {
    const broken: ArcJudge = { name: "broken", judge: async () => { throw new Error("down"); } };
    const run = await runConsistencyEval(consistencyCases(), { judge: broken });
    expect(run.passed).toBe(0);
    expect(run.judgeErrors).toHaveLength(13);
  });
});

describe("ArcEvalStore", () => {
  async function store() {
    const dir = await mkdtemp(join(tmpdir(), "arc-eval-store-"));
    roots.push(dir);
    let t = Date.parse("2026-12-16T01:00:00.000Z");
    return new ArcEvalStore(dir, () => new Date((t += 1000)));
  }

  it("persists runs newest-first and rejects bad ids", async () => {
    const s = await store();
    const run = await runConsistencyEval(consistencyCases());
    const a = s.newRunId();
    const b = s.newRunId();
    expect(ArcEvalStore.isRunId(a)).toBe(true);
    await s.saveRun({ runId: a, at: "t1", judgeMode: "none", judgeName: null, includeRegression: true, run, regressionAdded: [] });
    await s.saveRun({ runId: b, at: "t2", judgeMode: "fake", judgeName: "fake-verdict-judge", includeRegression: true, run, regressionAdded: [] });
    expect((await s.listRuns()).map((r) => r.runId)).toEqual([b, a]);
    expect((await s.getRun(a)).run.passed).toBe(13);
    await expect(s.getRun("../../etc")).rejects.toMatchObject({ code: "ARC_INVALID_REQUEST" });
    await expect(s.getRun("run-20261216010000-abcdef")).rejects.toMatchObject({ code: "ARC_EVAL_RUN_MISSING" });
  });

  it("records decisions and only changes the active config when promoted and applied", async () => {
    const s = await store();
    expect((await s.loadRsiState()).activeConfig).toEqual(DEFAULT_TUNABLE_CONFIG);
    const bad = { id: "relax", rationale: "", changes: { "audit.checks.timeline": false } };
    const rejected = await evaluatePatch(DEFAULT_TUNABLE_CONFIG, bad, consistencyCases(), []);
    await s.recordDecision(bad, "none", rejected, true);
    expect((await s.loadRsiState()).activeConfig).toEqual(DEFAULT_TUNABLE_CONFIG);
    const good = { id: "suffix", rationale: "", changes: { "prompt.promptSuffix": "冷峻" } };
    const promoted = await evaluatePatch(DEFAULT_TUNABLE_CONFIG, good, consistencyCases(), []);
    await s.recordDecision(good, "none", promoted, false);
    expect((await s.loadRsiState()).activeConfig.prompt.promptSuffix).toBe("");
    const { state } = await s.recordDecision(good, "none", promoted, true);
    expect(state.activeConfig.prompt.promptSuffix).toBe("冷峻");
    expect(state.decisions.map((d) => [d.patch.id, d.promoted, d.applied])).toEqual([["suffix", true, true], ["suffix", true, false], ["relax", false, false]]);
  });
});

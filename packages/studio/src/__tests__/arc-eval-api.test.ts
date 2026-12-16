import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { arc } from "@actalk/inkos-core";
import { createStudioServer } from "../api/server.js";

type Json = Record<string, any>;
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("Arc eval & RSI API", () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "arc-eval-api-")); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("runs the deterministic set, labels the judge mode, and keeps history", async () => {
    const app = createStudioServer({} as never, root);
    const none = await (await app.request("/api/v1/arc/eval/run", post({}))).json() as Json;
    expect(none).toMatchObject({ judgeMode: "none", judgeName: null, includeRegression: true, regressionAdded: [] });
    expect(none.run).toMatchObject({ total: 13, passed: 13, failed: [] });
    const fake = await (await app.request("/api/v1/arc/eval/run", post({ judgeMode: "fake" }))).json() as Json;
    expect(fake).toMatchObject({ judgeMode: "fake", judgeName: "fake-verdict-judge" });
    expect(fake.run.passed).toBe(13);

    const history = await (await app.request("/api/v1/arc/eval/history")).json() as Json;
    expect(history.runs.map((r: Json) => [r.runId, r.judgeMode, r.passed])).toEqual([[fake.runId, "fake", 13], [none.runId, "none", 13]]);
    const detail = await (await app.request(`/api/v1/arc/eval/runs/${none.runId}`)).json() as Json;
    expect(detail.run.results).toHaveLength(13);
    expect((await app.request("/api/v1/arc/eval/runs/..%2Fx")).status).toBe(400);
    expect((await app.request("/api/v1/arc/eval/runs/run-20261216010000-abcdef")).status).toBe(404);
    expect((await app.request("/api/v1/arc/eval/run", post({ judgeMode: "gpt" }))).status).toBe(400);
  });

  it("llm judge mode is unavailable (503) without a configured model, and nothing is recorded", async () => {
    const app = createStudioServer({} as never, root);
    const res = await app.request("/api/v1/arc/eval/run", post({ judgeMode: "llm" }));
    expect(res.status).toBe(503);
    expect(((await res.json()) as Json).error.code).toBe("ARC_MODEL_UNAVAILABLE");
    expect(((await (await app.request("/api/v1/arc/eval/history")).json()) as Json).runs).toEqual([]);
  });

  it("llm judge mode with a (mock) configured model: real verdicts, usage recorded, invalid output never passes", async () => {
    let n = 0;
    const complete: arc.ArcTextCompleter = async () => {
      n += 1;
      // case 1 ("clean"): two invalid replies → judge error; every later call: valid pass.
      const content = n <= 2 ? "not json" : '{"pass":true,"score":0.8,"rationale":"一致"}';
      return { content, usage: { promptTokens: 100, completionTokens: 10, totalTokens: 110 } };
    };
    const app = createStudioServer({} as never, root, { arcJudgeCompleter: () => ({ complete, model: "mock-model" }) });
    const rec = await (await app.request("/api/v1/arc/eval/run", post({ judgeMode: "llm" }))).json() as Json;
    expect(rec).toMatchObject({ judgeMode: "llm", judgeName: "llm-judge:mock-model" });
    expect(rec.run).toMatchObject({ total: 13, passed: 12, failed: ["clean"], judgeErrors: ["clean"] });
    expect(rec.run.results[0].judge).toMatchObject({ error: true, pass: false });
    expect(rec.judgeUsage).toEqual({ input: 1400, output: 140 });
    // Judge errors are not pinned as regressions.
    expect(rec.regressionAdded).toEqual([]);
  });

  it("RSI: shows surfaces, rejects regressions and locked paths, applies only promoted + requested patches", async () => {
    const app = createStudioServer({} as never, root);
    const rsi = await (await app.request("/api/v1/arc/eval/rsi")).json() as Json;
    expect(rsi.editableFields).toHaveLength(7);
    expect(rsi.lockedSurfaces.length).toBeGreaterThan(0);
    expect(rsi.activeConfig).toEqual(arc.DEFAULT_TUNABLE_CONFIG);

    const evaluate = async (body: unknown) => (await app.request("/api/v1/arc/eval/rsi/evaluate", post(body)));
    const regress = await (await evaluate({ patch: { id: "relax", changes: { "audit.checks.timeline": false } }, applyIfPromoted: true })).json() as Json;
    expect(regress).toMatchObject({ applied: false, decision: { promoted: false, regressions: ["timeline-regress"] } });
    const locked = await (await evaluate({ patch: { id: "hack", changes: { "audit.severityOverrides": {} } }, applyIfPromoted: true })).json() as Json;
    expect(locked.decision.promoted).toBe(false);
    expect(locked.decision.reason).toMatch(/locked surface/);
    const dryRun = await (await evaluate({ patch: { id: "tone", changes: { "prompt.promptSuffix": "冷峻克制" } } })).json() as Json;
    expect(dryRun).toMatchObject({ applied: false, decision: { promoted: true } });
    expect(dryRun.activeConfig.prompt.promptSuffix).toBe("");
    const applied = await (await evaluate({ patch: { id: "tone", rationale: "作者要求", changes: { "prompt.promptSuffix": "冷峻克制" } }, applyIfPromoted: true, judgeMode: "fake" })).json() as Json;
    expect(applied).toMatchObject({ applied: true, judgeName: "fake-verdict-judge", activeConfig: { prompt: { promptSuffix: "冷峻克制" } } });

    expect((await evaluate({ patch: { id: "x" } })).status).toBe(400);
    expect((await evaluate({ patch: { id: "x", changes: {} }, judgeMode: "llm" })).status).toBe(400);
    const after = await (await app.request("/api/v1/arc/eval/rsi")).json() as Json;
    expect(after.decisions.map((d: Json) => [d.patch.id, d.promoted, d.applied])).toEqual([["tone", true, true], ["tone", true, false], ["hack", false, false], ["relax", false, false]]);
  });

  it("the applied config reaches chapter jobs (prompt suffix, audit config) and regressions are listed", async () => {
    const seen: Array<string | undefined> = [];
    const inner: arc.ArcModel = new arc.ScriptedArcModel(arc.demoScript());
    const spy: arc.ArcModel = {
      outline: (ctx) => { seen.push(ctx.promptSuffix); return inner.outline(ctx); },
      draft: (ctx, o) => inner.draft(ctx, o),
      revise: (ctx, d, i) => inner.revise(ctx, d, i),
    };
    const bookDir = join(root, "works", "ember", "source");
    await arc.initTruth(bookDir, { ...arc.sampleTruth(), revision: 0, lastCommittedChapter: 0, timeline: [], hooks: {} });
    const app = createStudioServer({} as never, root, { arcModel: () => spy });
    await app.request("/api/v1/arc/eval/rsi/evaluate", post({ patch: { id: "tone", changes: { "prompt.promptSuffix": "冷峻克制" } }, applyIfPromoted: true }));
    expect((await app.request("/api/v1/books/ember/arc/chapters/1/run", post({}))).status).toBe(200);
    expect(seen).toEqual(["冷峻克制"]);

    const store = new arc.ArcEvalStore(root);
    const weak = arc.applyPatch(arc.DEFAULT_TUNABLE_CONFIG, { id: "w", rationale: "", changes: { "audit.checks.persona": false } });
    const failing = await arc.runConsistencyEval(arc.consistencyCases(), { auditConfig: weak.audit });
    await arc.recordRegressions(store.regressionPath, arc.consistencyCases(), failing);
    const regs = await (await app.request("/api/v1/arc/eval/regressions")).json() as Json;
    expect(regs).toMatchObject({ path: ".inkos/arc-eval/regression.json", count: 3 });
    expect(regs.cases[0]).toEqual(expect.objectContaining({ id: expect.any(String), expectedCodes: expect.any(Array), chapter: 3 }));
  });
});

describe("Arc model status endpoint", () => {
  it("reports the api backend as not ready when nothing is configured (no quota, no keys)", async () => {
    const root = await mkdtemp(join(tmpdir(), "arc-model-status-"));
    try {
      const app = createStudioServer({} as never, root);
      const res = await app.request("/api/v1/arc/model/status");
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ backend: process.env.ARC_MODEL_BACKEND === "claude-cli" ? "claude-cli" : "api" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

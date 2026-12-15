import { describe, expect, it } from "vitest";
import {
  describeJudgeMode,
  evaluateArcRsiPatch,
  fetchArcEvalBundle,
  fetchArcEvalRun,
  formatEvalError,
  runArcEval,
  type EvalHistoryResponse,
  type EvalRegressionsResponse,
  type EvalRsiStateResponse,
  type EvalRunRecord,
} from "./arc-eval-api";
import { ArcApiError } from "./arc-api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE_RUN: EvalRunRecord = {
  runId: "run-20261216-01",
  at: "2026-12-16T02:10:00.000Z",
  judgeMode: "fake",
  judgeName: "fake-verdict-judge",
  regressionAdded: [],
  run: {
    total: 2,
    passed: 2,
    failed: [],
    results: [
      {
        id: "clean",
        pass: true,
        assertionPass: true,
        expectedCodes: [],
        actualCodes: [],
        judge: { pass: true, score: 1, rationale: "verdict=pass, expectedBlocking=false" },
      },
      {
        id: "leak-text",
        pass: true,
        assertionPass: true,
        expectedCodes: ["knowledge_leak"],
        actualCodes: ["knowledge_leak"],
        judge: { pass: true, score: 1, rationale: "verdict=needs_author, expectedBlocking=true" },
      },
    ],
  },
};

const SAMPLE_HISTORY: EvalHistoryResponse = {
  runs: [
    {
      runId: SAMPLE_RUN.runId,
      at: SAMPLE_RUN.at,
      judgeMode: "fake",
      judgeName: "fake-verdict-judge",
      total: 2,
      passed: 2,
      failed: [],
      regressionAdded: [],
    },
  ],
};

const SAMPLE_REGRESSIONS: EvalRegressionsResponse = {
  path: ".inkos/arc-eval/regression.json",
  count: 1,
  cases: [{ id: "timeline-regress", description: "时间线倒退未标闪回", expectedCodes: ["timeline_regression"], chapter: 3 }],
};

const SAMPLE_RSI: EvalRsiStateResponse = {
  activeConfig: {
    audit: { checks: { persona: true, hook: true, timeline: true, style: true }, hookGraceChapters: 0 },
    retrieval: { settingSearchLimit: 3 },
    prompt: { promptSuffix: "" },
  },
  editableFields: [
    "audit.hookGraceChapters",
    "audit.checks.persona",
    "audit.checks.hook",
    "audit.checks.timeline",
    "audit.checks.style",
    "retrieval.settingSearchLimit",
    "prompt.promptSuffix",
  ],
  lockedSurfaces: ["audit assertions", "StoryTruth schema", "ProposalStore commit path"],
  decisions: [],
};

describe("arc-eval-api client & Judge labeling", () => {
  it("loads live eval bundle (history, regressions, rsi) and single run detail", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/arc/eval/history")) return jsonResponse(SAMPLE_HISTORY);
      if (url.endsWith("/arc/eval/regressions")) return jsonResponse(SAMPLE_REGRESSIONS);
      if (url.endsWith("/arc/eval/rsi")) return jsonResponse(SAMPLE_RSI);
      if (url.endsWith(`/arc/eval/runs/${SAMPLE_RUN.runId}`)) return jsonResponse(SAMPLE_RUN);
      return jsonResponse({ error: "not found" }, 404);
    };

    const bundle = await fetchArcEvalBundle({ fetchImpl: mockFetch });
    expect(bundle.mode).toBe("live");
    expect(bundle.history?.runs).toHaveLength(1);
    expect(bundle.regressions?.count).toBe(1);
    expect(bundle.rsi?.activeConfig.retrieval.settingSearchLimit).toBe(3);

    const detail = await fetchArcEvalRun(SAMPLE_RUN.runId, { fetchImpl: mockFetch });
    expect(detail.run.passed).toBe(2);
    expect(detail.judgeMode).toBe("fake");
  });

  it("reports backend_unavailable when all eval routes return 404", async () => {
    const mockFetch: typeof fetch = async () => new Response("Not Found", { status: 404 });
    const bundle = await fetchArcEvalBundle({ fetchImpl: mockFetch });
    expect(bundle.mode).toBe("backend_unavailable");
  });

  it("triggers eval run and RSI patch evaluation with contract payloads", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (String(input).endsWith("/arc/eval/run")) return jsonResponse(SAMPLE_RUN);
      return jsonResponse({
        decision: {
          patchId: "p-1",
          promoted: true,
          reason: "no regression; 2/2 → 2/2",
          baseline: SAMPLE_RUN.run,
          candidate: SAMPLE_RUN.run,
          regressions: [],
          config: { ...SAMPLE_RSI.activeConfig, retrieval: { settingSearchLimit: 5 } },
        },
        applied: false,
        judgeMode: "fake",
        judgeName: "fake-verdict-judge",
      });
    };

    await runArcEval({ judgeMode: "none" }, { fetchImpl: mockFetch });
    const evalRes = await evaluateArcRsiPatch(
      {
        patch: { id: "p-1", rationale: "扩充设定检索条数", changes: { "retrieval.settingSearchLimit": 5 } },
        judgeMode: "fake",
        applyIfPromoted: false,
      },
      { fetchImpl: mockFetch },
    );

    expect(calls[0]).toEqual({
      url: "/api/v1/arc/eval/run",
      method: "POST",
      body: { includeRegression: true, judgeMode: "none" },
    });
    expect(calls[1].url).toBe("/api/v1/arc/eval/rsi/evaluate");
    expect(evalRes.decision.promoted).toBe(true);
    expect(evalRes.applied).toBe(false);
  });

  it("explicitly labels unconfigured/fake Judge vs real LLM Judge and formats 501/locked errors", () => {
    const none = describeJudgeMode("none", null);
    expect(none.isRealLlm).toBe(false);
    expect(none.labelZh).toContain("无 Judge");

    const fake = describeJudgeMode("fake", "fake-verdict-judge");
    expect(fake.isRealLlm).toBe(false);
    expect(fake.labelZh).toContain("非 LLM");

    const llm = describeJudgeMode("llm", "claude-judge");
    expect(llm.isRealLlm).toBe(true);

    const err501 = formatEvalError(new ArcApiError(501, "ARC_JUDGE_NOT_IMPLEMENTED", "no llm judge"));
    expect(err501.code).toBe("ARC_JUDGE_NOT_IMPLEMENTED");
    expect(err501.title).toContain("尚未实现");

    const errLocked = formatEvalError(new ArcApiError(422, "ARC_PATCH_LOCKED", "locked surface"));
    expect(errLocked.code).toBe("ARC_PATCH_LOCKED");
    expect(errLocked.title).toContain("锁定");
  });
});

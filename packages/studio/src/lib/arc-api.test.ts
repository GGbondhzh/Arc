import { describe, expect, it } from "vitest";
import {
  ArcApiError,
  approveArcProposal,
  fetchArcModelStatus,
  fetchArcWorkbenchBundle,
  formatArcErrorForAuthor,
  rejectArcProposal,
  resolveModelBannerState,
  resumeArcChapter,
  undoArcProposal,
  writeNextArcChapter,
  type ArcAuditsResponse,
  type ArcPipelineResponse,
  type ArcProposalsResponse,
  type ArcTruthResponse,
} from "./arc-api";
import {
  deriveAuditEmptyState,
  mapArcAuditsToItems,
  mapArcPipelineToItems,
  mapArcProposalsToItems,
  mapArcTruthToItems,
  mapCoreStageToPipelineStage,
  resolveDisplayedChapterCount,
} from "../components/workbench/ArcWorkbenchData";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE_LIVE_TRUTH: ArcTruthResponse = {
  truth: {
    schemaVersion: 1,
    bookId: "fog-harbor",
    revision: 4,
    lastCommittedChapter: 10,
    characters: {
      lin_yan: {
        id: "lin_yan",
        name: "林砚",
        traits: ["旧港档案官"],
        knows: ["sec_tide"],
        inventory: ["09号铜钥匙"],
        version: 3,
      },
    },
    settings: {
      curfew: {
        id: "curfew",
        title: "电报房落锁规则",
        body: "每晚 22:00 落锁。",
        keywords: ["电报房", "22:00"],
        version: 2,
      },
    },
    secrets: {
      sec_tide: {
        id: "sec_tide",
        description: "潮汐协议真相",
        keywords: ["潮汐协议"],
        version: 1,
      },
    },
    hooks: {
      h_04: {
        id: "h_04",
        description: "09 号铜钥匙",
        plantedChapter: 3,
        dueByChapter: 12,
        status: "open",
        version: 1,
      },
    },
    timeline: [
      {
        id: "ev_10",
        chapter: 10,
        day: 14,
        description: "林砚寄存潮汐钟齿轮",
        flashback: false,
        version: 1,
      },
    ],
  },
  truthHash: "abc12345",
  counts: { characters: 1, settings: 1, secrets: 1, openHooks: 1, resolvedHooks: 0, timeline: 1 },
};

const SAMPLE_LIVE_PIPELINE: ArcPipelineResponse = {
  bookId: "fog-harbor",
  truthRevision: 4,
  chapters: [
    {
      chapter: 10,
      stage: "done",
      status: "done",
      revisions: 0,
      proposalId: "ch0010-p1",
      proposalStatus: "committed",
      title: "失准的十七分钟",
      wordCount: 3680,
      auditSummary: { verdict: "pass", totalIssues: 0, blockingIssues: 0 },
    },
    {
      chapter: 11,
      stage: "await_author",
      status: "awaiting_author",
      revisions: 2,
      proposalId: "ch0011-p1",
      proposalStatus: "awaiting_author",
      title: "三号码头的回声",
      wordCount: 3510,
      auditSummary: { verdict: "needs_author", totalIssues: 2, blockingIssues: 1 },
    },
    {
      chapter: 12,
      stage: "revise",
      status: "halted",
      revisions: 1,
      proposalId: "ch0012-p1",
      proposalStatus: "audited",
      title: "九号暗闸",
      wordCount: 2890,
      lastError: { code: "ARC_BUDGET_EXCEEDED", message: "Chapter 12 over budget" },
      traceSummary: {
        durationMs: 92000,
        tokens: { input: 38900, output: 13500, total: 52400 },
        modelCalls: 4,
        auditCount: 2,
        revisionCount: 1,
        budgetExceeded: true,
      },
    },
  ],
};

const SAMPLE_LIVE_AUDITS: ArcAuditsResponse = {
  bookId: "fog-harbor",
  reports: [
    {
      proposalId: "ch0011-p1",
      proposalStatus: "awaiting_author",
      chapter: 11,
      verdict: "needs_author",
      checkedDimensions: ["truth", "persona", "hook", "timeline", "style"],
      issues: [
        {
          code: "knowledge_leak",
          dimension: "persona",
          severity: "blocker",
          message: "沈清弦提前提及潮汐协议",
          source: "assertion",
          evidence: [
            { line: 42, quote: "沈清弦道：「潮汐协议早就改了卷宗。」" },
            { truthRef: { kind: "secret", id: "sec_tide", version: 1 } },
          ],
        },
        {
          code: "sentence_too_long",
          dimension: "style",
          severity: "minor",
          message: "1 sentence exceeds 80 chars",
          source: "assertion",
          evidence: [],
        },
      ],
    },
  ],
};

const SAMPLE_LIVE_PROPOSALS: ArcProposalsResponse = {
  bookId: "fog-harbor",
  truthRevision: 4,
  proposals: [
    {
      id: "ch0011-p1",
      chapter: 11,
      title: "三号码头的回声",
      status: "awaiting_author",
      baseRevision: 4,
      isStale: false,
      revisions: 2,
      wordCount: 3510,
      ops: [{ op: "hook.resolve", hookId: "h_04" }],
      truthDiffPreview: [
        {
          op: "hook.resolve",
          targetKind: "hook",
          targetId: "h_04",
          before: "status: open",
          after: "status: resolved (chapter 11)",
        },
      ],
      auditSummary: { verdict: "needs_author", blockingCodes: ["knowledge_leak"], totalIssues: 2 },
      revertEligibility: { canRevert: false, reason: "not_committed" },
      history: [{ from: null, to: "awaiting_author", actor: "system", at: "2026-12-16T01:00:00.000Z" }],
    },
  ],
};

describe("arc-api client & workbench mappers", () => {
  it("loads live workbench bundle and maps truth, pipeline, audits, and proposals", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/arc/truth")) return jsonResponse(SAMPLE_LIVE_TRUTH);
      if (url.endsWith("/arc/pipeline")) return jsonResponse(SAMPLE_LIVE_PIPELINE);
      if (url.endsWith("/arc/audits")) return jsonResponse(SAMPLE_LIVE_AUDITS);
      if (url.endsWith("/arc/proposals")) return jsonResponse(SAMPLE_LIVE_PROPOSALS);
      return jsonResponse({ error: "not found" }, 404);
    };

    const bundle = await fetchArcWorkbenchBundle("fog-harbor", { fetchImpl: mockFetch });
    expect(bundle.mode).toBe("live");
    expect(bundle.truth?.truth.revision).toBe(4);

    const truthItems = mapArcTruthToItems(bundle.truth!.truth);
    expect(truthItems.map((i) => i.category)).toEqual(["character", "setting", "secret", "hook", "timeline"]);

    const pipelineItems = mapArcPipelineToItems(bundle.pipeline!.chapters);
    expect(pipelineItems.map((c) => [c.number, c.stage, c.jobStatus])).toEqual([
      [10, "commit", "done"],
      [11, "confirm", "awaiting_author"],
      [12, "revise", "halted"],
    ]);
    expect(pipelineItems[2].budgetExceeded).toBe(true);

    const auditItems = mapArcAuditsToItems(bundle.audits!.reports);
    expect(auditItems).toHaveLength(2);
    expect(auditItems[0].severity).toBe("high");
    expect(auditItems[0].sourceTruthFile).toBe("secret:sec_tide (v1)");
    expect(auditItems[1].severity).toBe("low");

    const proposalItems = mapArcProposalsToItems(bundle.proposals!.proposals);
    expect(proposalItems).toHaveLength(1);
    expect(proposalItems[0].blockingCodes).toEqual(["knowledge_leak"]);
    expect(proposalItems[0].diffItems[0].after).toContain("resolved");
  });

  it("distinguishes ARC_TRUTH_MISSING (uninitialized) from 404 backend_unavailable", async () => {
    const uninitFetch: typeof fetch = async () =>
      jsonResponse({ error: { code: "ARC_TRUTH_MISSING", message: "No story truth" } }, 404);
    const uninitBundle = await fetchArcWorkbenchBundle("new-book", { fetchImpl: uninitFetch });
    expect(uninitBundle.mode).toBe("uninitialized");

    const missingRouteFetch: typeof fetch = async () => new Response("Not Found", { status: 404 });
    const missingBundle = await fetchArcWorkbenchBundle("new-book", { fetchImpl: missingRouteFetch });
    expect(missingBundle.mode).toBe("backend_unavailable");
  });

  it("surfaces 409 ARC_HUMAN_EDITED with hash details on undo", async () => {
    const mockFetch: typeof fetch = async () =>
      jsonResponse(
        {
          error: {
            code: "ARC_HUMAN_EDITED",
            message: "Chapter 11 was changed after commit; revert blocked",
            details: { expectedHash: "a1b2c3d4e5f6", actualHash: "998877665544" },
          },
        },
        409,
      );

    await expect(undoArcProposal("fog-harbor", "ch0011-p1", { fetchImpl: mockFetch })).rejects.toThrow(ArcApiError);
    try {
      await undoArcProposal("fog-harbor", "ch0011-p1", { fetchImpl: mockFetch });
    } catch (e) {
      const formatted = formatArcErrorForAuthor(e);
      expect(formatted.code).toBe("ARC_HUMAN_EDITED");
      expect(formatted.detail).toContain("a1b2c3d4");
      expect(formatted.detail).toContain("99887766");
    }
  });

  it("surfaces 422 ARC_UNRESOLVED_CONFLICTS with missing blocking codes on approve", async () => {
    const mockFetch: typeof fetch = async () =>
      jsonResponse(
        {
          error: {
            code: "ARC_UNRESOLVED_CONFLICTS",
            message: "Blocking audit issues not accepted",
            details: { missing: ["knowledge_leak", "timeline_regression"] },
          },
        },
        422,
      );

    try {
      await approveArcProposal("fog-harbor", "ch0011-p1", {}, { fetchImpl: mockFetch });
      expect.unreachable("should have thrown");
    } catch (e) {
      const formatted = formatArcErrorForAuthor(e);
      expect(formatted.code).toBe("ARC_UNRESOLVED_CONFLICTS");
      expect(formatted.blockingCodes).toEqual(["knowledge_leak", "timeline_regression"]);
    }
  });

  it("sends approve, reject, and resume payloads matching contract", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return jsonResponse({ proposal: { id: "ch0011-p1", status: "committed" }, job: SAMPLE_LIVE_PIPELINE.chapters[2] });
    };

    await approveArcProposal("fog-harbor", "ch0011-p1", { overrideIssueCodes: ["knowledge_leak"] }, { fetchImpl: mockFetch });
    await rejectArcProposal("fog-harbor", "ch0011-p1", { note: "重写结尾" }, { fetchImpl: mockFetch });
    await resumeArcChapter("fog-harbor", 12, { resumeHalted: true, budget: { maxTokens: 80000 } }, { fetchImpl: mockFetch });

    expect(calls[0]).toEqual({
      url: "/api/v1/books/fog-harbor/arc/proposals/ch0011-p1/approve",
      method: "POST",
      body: { autoCommit: true, overrideIssueCodes: ["knowledge_leak"] },
    });
    expect(calls[1]).toEqual({
      url: "/api/v1/books/fog-harbor/arc/proposals/ch0011-p1/reject",
      method: "POST",
      body: { note: "重写结尾" },
    });
    expect(calls[2]).toEqual({
      url: "/api/v1/books/fog-harbor/arc/chapters/12/resume",
      method: "POST",
      body: { resumeHalted: true, budget: { maxTokens: 80000 } },
    });
  });

  it("maps all 8 core chapter stages to the 6-stage UI track", () => {
    expect(mapCoreStageToPipelineStage("outline")).toBe("outline");
    expect(mapCoreStageToPipelineStage("draft")).toBe("draft");
    expect(mapCoreStageToPipelineStage("audit")).toBe("audit");
    expect(mapCoreStageToPipelineStage("revise")).toBe("revise");
    expect(mapCoreStageToPipelineStage("await_author")).toBe("confirm");
    expect(mapCoreStageToPipelineStage("persist")).toBe("commit");
    expect(mapCoreStageToPipelineStage("state_update")).toBe("commit");
    expect(mapCoreStageToPipelineStage("done")).toBe("commit");
  });

  it("prefers Arc pipeline chapter count over upstream 0 and labels source", () => {
    const arcCount = resolveDisplayedChapterCount({
      bookId: "fog-harbor",
      activeBookId: "fog-harbor",
      upstreamCount: 0,
      arcPipelineChapters: SAMPLE_LIVE_PIPELINE.chapters,
    });
    expect(arcCount.source).toBe("arc");
    expect(arcCount.count).toBe(3);
    expect(arcCount.badgeTextZh).toBe("Arc 3 章");
    expect(arcCount.detailLabelZh).toContain("Arc");

    const fallbackCount = resolveDisplayedChapterCount({
      bookId: "other-book",
      activeBookId: "fog-harbor",
      upstreamCount: 7,
      arcPipelineChapters: SAMPLE_LIVE_PIPELINE.chapters,
    });
    expect(fallbackCount.source).toBe("upstream");
    expect(fallbackCount.count).toBe(7);
    expect(fallbackCount.badgeTextZh).toBe("7 章");
  });

  it("distinguishes audit empty states: not_connected, never_audited, resolved_after_revision, passed_clean", () => {
    const notConn = deriveAuditEmptyState({
      isArcLive: false,
      reports: null,
      pipelineChapters: null,
    });
    expect(notConn.kind).toBe("not_connected");

    const neverAudited = deriveAuditEmptyState({
      isArcLive: true,
      reports: [],
      pipelineChapters: [],
    });
    expect(neverAudited.kind).toBe("never_audited");
    expect(neverAudited.titleZh).toContain("已接入 Arc 审计");

    const resolvedAfterRev = deriveAuditEmptyState({
      isArcLive: true,
      reports: [
        {
          proposalId: "ch0011-p1",
          proposalStatus: "committed",
          chapter: 11,
          verdict: "pass",
          checkedDimensions: ["truth", "persona"],
          issues: [],
        },
      ],
      pipelineChapters: SAMPLE_LIVE_PIPELINE.chapters,
    });
    expect(resolvedAfterRev.kind).toBe("resolved_after_revision");
    expect(resolvedAfterRev.badgeZh).toContain("冲突已修订");

    const passedClean = deriveAuditEmptyState({
      isArcLive: true,
      reports: [
        {
          proposalId: "ch0010-p1",
          proposalStatus: "committed",
          chapter: 10,
          verdict: "pass",
          checkedDimensions: ["truth", "persona"],
          issues: [],
        },
      ],
      pipelineChapters: SAMPLE_LIVE_PIPELINE.chapters,
    });
    expect(passedClean.kind).toBe("passed_clean");
    expect(passedClean.badgeZh).toContain("0 冲突");
  });

  it("formats 503 ARC_MODEL_UNAVAILABLE and 429 ARC_MODEL_RATE_LIMITED for authors", () => {
    const unavail = formatArcErrorForAuthor(new ArcApiError(503, "ARC_MODEL_UNAVAILABLE", "no model"));
    expect(unavail.code).toBe("ARC_MODEL_UNAVAILABLE");
    expect(unavail.detail).toContain("模型配置");
    expect(unavail.action).toBe("open_services");

    const running = formatArcErrorForAuthor(new ArcApiError(409, "ARC_JOB_RUNNING", "already running"));
    expect(running.code).toBe("ARC_JOB_RUNNING");
    expect(running.title).toContain("正在运行");

    const limited = formatArcErrorForAuthor(new ArcApiError(429, "ARC_MODEL_RATE_LIMITED", "rate limited"));
    expect(limited.code).toBe("ARC_MODEL_RATE_LIMITED");
    expect(limited.title).toContain("限流");
  });

  it("calls POST /arc/chapters/write-next and supports both 200 sync proposal and 202 async running responses", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    let mode: "sync" | "async" | "no_model" = "sync";
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (mode === "sync") {
        return jsonResponse({
          job: SAMPLE_LIVE_PIPELINE.chapters[1],
          proposal: SAMPLE_LIVE_PROPOSALS.proposals[0],
        });
      }
      if (mode === "async") {
        return jsonResponse({ status: "running", chapter: 12 }, 202);
      }
      return jsonResponse(
        { error: { code: "ARC_MODEL_UNAVAILABLE", message: "No Arc model configured" } },
        503,
      );
    };

    const syncRes = await writeNextArcChapter("fog-harbor", { budget: { maxTokens: 60000 } }, { fetchImpl: mockFetch });
    expect(calls[0]).toEqual({
      url: "/api/v1/books/fog-harbor/arc/chapters/write-next",
      method: "POST",
      body: { budget: { maxTokens: 60000 } },
    });
    expect(syncRes.proposal?.status).toBe("awaiting_author");

    mode = "async";
    const asyncRes = await writeNextArcChapter("fog-harbor", {}, { fetchImpl: mockFetch });
    expect(asyncRes.status).toBe("running");
    expect(asyncRes.chapter).toBe(12);

    mode = "no_model";
    await expect(writeNextArcChapter("fog-harbor", {}, { fetchImpl: mockFetch })).rejects.toMatchObject({
      status: 503,
      code: "ARC_MODEL_UNAVAILABLE",
    });
  });

  it("fetches /api/v1/arc/model/status and resolves banner state for claude-cli vs unconfigured", async () => {
    const cliStatusFetch: typeof fetch = async (input) => {
      expect(String(input)).toBe("/api/v1/arc/model/status");
      return jsonResponse({
        backend: "claude-cli",
        model: "opus",
        effort: "medium",
        ready: true,
        cli: { found: true, version: "2.1.4 (Claude Code)" },
        note: "claude CLI reachable",
      });
    };

    const status = await fetchArcModelStatus({ fetchImpl: cliStatusFetch });
    expect(status?.ready).toBe(true);
    expect(status?.cli?.version).toContain("2.1.4");

    // 1. claude-cli ready + no API service -> subscription_ready (never false unconfigured warning)
    const subBanner = resolveModelBannerState({ hasServices: false, arcModelStatus: status });
    expect(subBanner).toEqual({
      kind: "subscription_ready",
      backend: "claude-cli",
      model: "opus",
      effort: "medium",
      version: "2.1.4 (Claude Code)",
    });

    // 2. Truly unconfigured (no API service & claude-cli not ready or 404) -> unconfigured
    const missingFetch: typeof fetch = async () => new Response("Not Found", { status: 404 });
    const nullStatus = await fetchArcModelStatus({ fetchImpl: missingFetch });
    expect(nullStatus).toBeNull();
    expect(resolveModelBannerState({ hasServices: false, arcModelStatus: nullStatus })).toEqual({
      kind: "unconfigured",
    });

    expect(
      resolveModelBannerState({
        hasServices: false,
        arcModelStatus: { backend: "claude-cli", model: "opus", effort: "medium", ready: false, note: "claude CLI not reachable" },
      }),
    ).toEqual({ kind: "unconfigured", note: "claude CLI not reachable" });

    // 3. API model configured -> hidden
    expect(resolveModelBannerState({ hasServices: true, arcModelStatus: null })).toEqual({ kind: "hidden" });
  });
});

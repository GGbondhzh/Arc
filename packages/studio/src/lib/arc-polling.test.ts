import { describe, expect, it } from "vitest";
import {
  ARC_POLL_ACTIVE_MS,
  deriveArcPollIntervalMs,
  mergeArcBundleRefresh,
} from "./arc-polling";
import type { ArcWorkbenchBundle } from "./arc-api";

function makeLiveBundle(overrides?: {
  jobStatuses?: Array<"running" | "awaiting_author" | "done" | "rejected" | "halted">;
  proposalStatuses?: Array<"draft" | "audited" | "awaiting_author" | "confirmed" | "committed" | "rejected" | "reverted">;
}): ArcWorkbenchBundle {
  const jobStatuses = overrides?.jobStatuses ?? ["done"];
  const proposalStatuses = overrides?.proposalStatuses ?? ["committed"];
  return {
    mode: "live",
    truth: null,
    pipeline: {
      bookId: "fog-harbor",
      truthRevision: 2,
      chapters: jobStatuses.map((status, i) => ({
        chapter: i + 1,
        stage: status === "done" ? "done" : status === "awaiting_author" ? "await_author" : "revise",
        status,
        revisions: 0,
      })),
    },
    audits: { bookId: "fog-harbor", reports: [] },
    proposals: {
      bookId: "fog-harbor",
      truthRevision: 2,
      proposals: proposalStatuses.map((status, i) => ({
        id: `ch000${i + 1}-p1`,
        chapter: i + 1,
        title: `第 ${i + 1} 章`,
        status,
        baseRevision: 1,
        revisions: 0,
        ops: [],
        history: [],
      })),
    },
    error: null,
  };
}

describe("arc-polling scheduling & error preservation", () => {
  it("polls every 5s when pipeline has running or halted chapters", () => {
    expect(
      deriveArcPollIntervalMs({
        hasActiveBook: true,
        isDocumentVisible: true,
        bundle: makeLiveBundle({ jobStatuses: ["done", "running"] }),
      }),
    ).toBe(ARC_POLL_ACTIVE_MS);

    expect(
      deriveArcPollIntervalMs({
        hasActiveBook: true,
        isDocumentVisible: true,
        bundle: makeLiveBundle({ jobStatuses: ["halted"] }),
      }),
    ).toBe(ARC_POLL_ACTIVE_MS);
  });

  it("polls every 5s when proposals are awaiting author confirmation", () => {
    expect(
      deriveArcPollIntervalMs({
        hasActiveBook: true,
        isDocumentVisible: true,
        bundle: makeLiveBundle({ jobStatuses: ["done"], proposalStatuses: ["awaiting_author"] }),
      }),
    ).toBe(ARC_POLL_ACTIVE_MS);
  });

  it("stops polling when all jobs and proposals are idle/terminal", () => {
    expect(
      deriveArcPollIntervalMs({
        hasActiveBook: true,
        isDocumentVisible: true,
        bundle: makeLiveBundle({ jobStatuses: ["done"], proposalStatuses: ["committed", "rejected", "reverted"] }),
      }),
    ).toBeNull();
  });

  it("pauses polling when the document is hidden (visibilitychange)", () => {
    expect(
      deriveArcPollIntervalMs({
        hasActiveBook: true,
        isDocumentVisible: false,
        bundle: makeLiveBundle({ jobStatuses: ["running"], proposalStatuses: ["awaiting_author"] }),
      }),
    ).toBeNull();
  });

  it("does not poll when no active book or bundle is not live", () => {
    expect(
      deriveArcPollIntervalMs({
        hasActiveBook: false,
        isDocumentVisible: true,
        bundle: makeLiveBundle({ jobStatuses: ["running"] }),
      }),
    ).toBeNull();

    expect(
      deriveArcPollIntervalMs({
        hasActiveBook: true,
        isDocumentVisible: true,
        bundle: { mode: "backend_unavailable", truth: null, pipeline: null, audits: null, proposals: null, error: null },
      }),
    ).toBeNull();
  });

  it("preserves previous live data when a refresh fails and surfaces the error", () => {
    const prev = makeLiveBundle({ jobStatuses: ["running"], proposalStatuses: ["awaiting_author"] });
    const nextErr: ArcWorkbenchBundle = {
      mode: "error",
      truth: null,
      pipeline: null,
      audits: null,
      proposals: null,
      error: { code: "ARC_NETWORK_ERROR", title: "Arc 操作未完成", detail: "Failed to fetch" },
    };

    const merged = mergeArcBundleRefresh(prev, nextErr);
    expect(merged.mode).toBe("live");
    expect(merged.pipeline).toBe(prev.pipeline);
    expect(merged.proposals).toBe(prev.proposals);
    expect(merged.error?.code).toBe("ARC_NETWORK_ERROR");
  });

  it("replaces live data and clears error when subsequent refresh succeeds", () => {
    const prevWithErr: ArcWorkbenchBundle = {
      ...makeLiveBundle({ jobStatuses: ["running"] }),
      error: { code: "ARC_NETWORK_ERROR", title: "err", detail: "temporary" },
    };
    const nextOk = makeLiveBundle({ jobStatuses: ["done"], proposalStatuses: ["committed"] });

    const merged = mergeArcBundleRefresh(prevWithErr, nextOk);
    expect(merged.mode).toBe("live");
    expect(merged.error).toBeNull();
    expect(merged.pipeline?.chapters[0].status).toBe("done");
  });

  it("returns error mode directly when there was no prior live data", () => {
    const nextErr: ArcWorkbenchBundle = {
      mode: "error",
      truth: null,
      pipeline: null,
      audits: null,
      proposals: null,
      error: { code: "HTTP_500", title: "Arc 操作未完成", detail: "Internal Error" },
    };
    expect(mergeArcBundleRefresh(null, nextErr)).toEqual(nextErr);
  });
});

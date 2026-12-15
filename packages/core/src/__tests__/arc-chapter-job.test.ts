import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initTruth, loadTruth } from "../arc/truth.js";
import { ScriptedArcModel } from "../arc/model.js";
import { decideChapter, loadChapterJob, runChapterJob, type ChapterJobDeps } from "../arc/chapter-job.js";
import { loadChapterTrace } from "../arc/trace.js";
import { arcPaths } from "../arc/paths.js";
import { demoScript, runArcDemo } from "../arc/demo.js";
import { sampleTruth } from "../arc/eval/cases.js";

const roots: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "arc-job-"));
  roots.push(dir);
  return dir;
}
afterEach(async () => { await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true }))); });

async function setup(extra: Partial<ChapterJobDeps> = {}) {
  const bookDir = await tempDir();
  // Fresh book at chapter 0 so the demo script's chapter 1 applies.
  await initTruth(bookDir, { ...sampleTruth(), revision: 0, lastCommittedChapter: 0, timeline: [], hooks: {} });
  const model = new ScriptedArcModel(demoScript());
  let t = 0;
  const deps: ChapterJobDeps = { bookDir, model, style: { bannedWords: [], notes: [] }, clock: () => (t += 10), ...extra };
  return { bookDir, model, deps };
}

describe("chapter job (long-running, resumable, author-gated)", () => {
  it("intercepts, revises, then parks at await_author without writing anything", async () => {
    const { bookDir, deps, model } = await setup();
    const r = await runChapterJob(deps, 1);
    expect(r.job).toMatchObject({ stage: "await_author", status: "awaiting_author", revisions: 1 });
    expect(r.proposal?.status).toBe("awaiting_author");
    expect(r.proposal?.audit?.verdict).toBe("pass");
    expect(model.calls.map((c) => c.method)).toEqual(["outline", "draft", "revise"]);
    await expect(readFile(arcPaths.chapter(bookDir, 1), "utf-8")).rejects.toMatchObject({ code: "ENOENT" });
    expect((await loadTruth(bookDir)).revision).toBe(0);

    // Running again without an author decision does nothing: "model finished" is not terminal.
    const again = await runChapterJob(deps, 1);
    expect(again.job.status).toBe("awaiting_author");
    expect(model.calls).toHaveLength(3);

    await decideChapter(bookDir, 1, "confirm");
    const done = await runChapterJob(deps, 1);
    expect(done.job).toMatchObject({ stage: "done", status: "done" });
    expect(done.proposal?.status).toBe("committed");
    expect((await loadTruth(bookDir)).revision).toBe(1);
    const index = JSON.parse(await readFile(join(bookDir, "arc", "state", "chapters.json"), "utf-8"));
    expect(index).toEqual([expect.objectContaining({ chapter: 1, truthRevision: 1 })]);
  });

  it("resumes from the persisted stage after an interruption without repeating earlier model calls", async () => {
    const { bookDir, deps, model } = await setup();
    model.failNext = { method: "revise", error: new Error("network dropped") };
    await expect(runChapterJob(deps, 1)).rejects.toThrow("network dropped");
    const saved = await loadChapterJob(bookDir, 1);
    expect(saved).toMatchObject({ stage: "revise", lastError: { code: "ARC_STAGE_FAILED" } });
    expect(saved?.outline).toBeTruthy();

    const resumed = await runChapterJob(deps, 1);
    expect(resumed.job.status).toBe("awaiting_author");
    expect(model.calls.map((c) => c.method)).toEqual(["outline", "draft", "revise", "revise"]);
  });

  it("suspends unresolved conflicts to the author after max revisions", async () => {
    const { deps } = await setup({ maxRevisions: 0 });
    const r = await runChapterJob(deps, 1);
    expect(r.job.status).toBe("awaiting_author");
    expect(r.proposal?.audit?.verdict).toBe("needs_author");
    expect(r.proposal?.audit?.issues[0]).toMatchObject({ code: "knowledge_leak", severity: "blocker" });
  });

  it("rejection ends the job with nothing written", async () => {
    const { bookDir, deps } = await setup();
    await runChapterJob(deps, 1);
    await decideChapter(bookDir, 1, "reject", { note: "重写" });
    const r = await runChapterJob(deps, 1);
    expect(r.job.status).toBe("rejected");
    expect((await loadTruth(bookDir)).revision).toBe(0);
  });

  it("records trace (tool calls, tokens, duration, audits, revisions) and halts on budget", async () => {
    const { bookDir, deps } = await setup();
    await runChapterJob(deps, 1);
    const trace = await loadChapterTrace(bookDir, 1);
    expect(trace).toMatchObject({ modelCalls: 3, tokens: { input: 3600, output: 2400, total: 6000 }, auditCount: 2, revisionCount: 1, budgetExceeded: false });
    expect(trace!.durationMs).toBeGreaterThan(0);
    expect(trace!.toolCalls.map((c) => c.tool)).toEqual(expect.arrayContaining(["search_settings", "propose_chapter", "revise_proposal"]));

    const tight = await setup({ budget: { maxTokens: 3000 } });
    const halted = await runChapterJob(tight.deps, 1);
    expect(halted.job).toMatchObject({ status: "halted", stage: "draft", lastError: { code: "ARC_BUDGET_EXCEEDED" } });
    expect((await loadChapterTrace(tight.bookDir, 1))?.budgetExceeded).toBe(true);
    await expect(runChapterJob(tight.deps, 1)).rejects.toMatchObject({ code: "ARC_JOB_HALTED" });
  });
});

describe("arc demo", () => {
  it("runs three chapters with an interception, confirmed commits, one revert and one blocked revert", async () => {
    const workDir = await tempDir();
    const lines: string[] = [];
    const summary = await runArcDemo({ workDir, chapters: 3, log: (l) => lines.push(l) });
    expect(summary).toMatchObject({ chaptersCommitted: [1, 2, 3], auditInterceptions: 1, revertSucceeded: true, revertBlocked: true, finalTruthRevision: 3 });
    const kinds = (await readFile(summary.evidencePath, "utf-8")).trim().split("\n").map((l) => JSON.parse(l).kind);
    expect(kinds).toEqual(expect.arrayContaining(["audit_intercepted", "awaiting_author", "committed", "reverted", "revert_blocked", "trace"]));
  });
});

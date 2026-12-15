import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { arc } from "@actalk/inkos-core";
import { createStudioServer } from "../api/server.js";

type Json = Record<string, any>;

/** Book at chapter 0 so the demo script's chapter 1 (leak → revise → clean) applies. */
async function seedBook(bookDir: string) {
  await arc.initTruth(bookDir, { ...arc.sampleTruth(), revision: 0, lastCommittedChapter: 0, timeline: [], hooks: {} });
}

async function waitForJob(bookDir: string, chapter: number, status: string) {
  for (let i = 0; i < 100; i++) {
    const job = await arc.loadChapterJob(bookDir, chapter);
    if (job?.status === status) return job;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`job ${chapter} never reached ${status}`);
}

describe("Arc write-next gate (runner integration, plan option A)", () => {
  let root: string;
  let bookDir: string;
  const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "arc-write-gate-"));
    bookDir = join(root, "works", "ember", "source");
    await seedBook(bookDir);
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  const server = (model?: arc.ArcModel) => createStudioServer({} as never, root, model ? { arcModel: () => model } : {});
  const chapterFile = () => readFile(arc.arcPaths.chapter(bookDir, 1), "utf-8");

  it("Arc mode produces a proposal and leaves truth untouched until the author approves; approval persists", async () => {
    const app = server(new arc.ScriptedArcModel(arc.demoScript()));
    const res = await app.request("/api/v1/books/ember/arc/chapters/write-next?sync=true", json({}));
    expect(res.status).toBe(200);
    const body = await res.json() as Json;
    expect(body.job).toMatchObject({ chapter: 1, stage: "await_author", status: "awaiting_author", revisions: 1 });
    expect(body.proposal).toMatchObject({ id: "ch0001-p1", status: "awaiting_author" });

    // Before approval: no chapter file, truth revision unchanged.
    await expect(chapterFile()).rejects.toMatchObject({ code: "ENOENT" });
    expect((await arc.loadTruth(bookDir)).revision).toBe(0);

    const approved = await app.request("/api/v1/books/ember/arc/proposals/ch0001-p1/approve", json({}));
    expect(approved.status).toBe(200);
    expect(await approved.json()).toMatchObject({ truthRevision: 1, proposal: { status: "committed" }, job: { status: "done" } });
    expect(await chapterFile()).toContain("林烬踏入青岚宗外门");
    expect((await arc.loadTruth(bookDir)).revision).toBe(1);

    // Undo protection still applies after a human edit.
    await writeFile(arc.arcPaths.chapter(bookDir, 1), "作者手改\n", "utf-8");
    const undo = await app.request("/api/v1/books/ember/arc/proposals/ch0001-p1/undo", json({}));
    expect(undo.status).toBe(409);
    expect(((await undo.json()) as Json).error.code).toBe("ARC_HUMAN_EDITED");
  });

  it("legacy POST /write-next with mode:\"arc\" runs asynchronously through the gate (202) and stops at await_author", async () => {
    const app = server(new arc.ScriptedArcModel(arc.demoScript()));
    const res = await app.request("/api/v1/books/ember/write-next", json({ mode: "arc" }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ status: "running", mode: "arc", bookId: "ember", chapter: 1 });
    const job = await waitForJob(bookDir, 1, "awaiting_author");
    expect(job.stage).toBe("await_author");
    await expect(chapterFile()).rejects.toMatchObject({ code: "ENOENT" });
    expect((await arc.loadTruth(bookDir)).revision).toBe(0);
  });

  it("legacy POST /write-next without mode keeps the upstream path: no Arc job, proposal or truth change", async () => {
    const app = server(new arc.ScriptedArcModel(arc.demoScript()));
    const res = await app.request("/api/v1/books/ember/write-next", json({}));
    // The upstream path is taken unchanged (here, with an empty test config, it fails the way upstream
    // does without a project config); the Arc gate is never entered.
    const body = await res.json() as Json;
    // Proof the upstream PipelineRunner path ran: its config loader rejects the test project (no inkos.json).
    expect(res.status).toBe(400);
    expect(body.error.code).toBe("LLM_CONFIG_ERROR");
    expect(body.mode).toBeUndefined();
    await new Promise((r) => setTimeout(r, 100));
    expect(await arc.loadChapterJob(bookDir, 1)).toBeNull();
    expect(await new arc.ProposalStore(bookDir).list()).toEqual([]);
    expect((await arc.loadTruth(bookDir)).revision).toBe(0);
  });

  it("rejects a second run for the same book while one is in flight (409 ARC_JOB_RUNNING)", async () => {
    const inner: arc.ArcModel = new arc.ScriptedArcModel(arc.demoScript());
    let releaseOutline!: () => void;
    const gate = new Promise<void>((r) => { releaseOutline = r; });
    const slow: arc.ArcModel = {
      outline: async (ctx) => { await gate; return inner.outline(ctx); },
      draft: (ctx, o) => inner.draft(ctx, o),
      revise: (ctx, d, i) => inner.revise(ctx, d, i),
    };
    const app = server(slow);
    const first = await app.request("/api/v1/books/ember/arc/chapters/write-next", json({}));
    expect(first.status).toBe(202);
    const second = await app.request("/api/v1/books/ember/arc/chapters/write-next", json({}));
    expect(second.status).toBe(409);
    expect(((await second.json()) as Json).error.code).toBe("ARC_JOB_RUNNING");
    const run = await app.request("/api/v1/books/ember/arc/chapters/1/run", json({}));
    expect(run.status).toBe(409);
    releaseOutline();
    await waitForJob(bookDir, 1, "awaiting_author");
    // Lock released after completion: a new call is accepted (job already waits for the author).
    const again = await app.request("/api/v1/books/ember/arc/chapters/write-next?sync=true", json({}));
    expect(again.status).toBe(200);
    expect(((await again.json()) as Json).job.status).toBe("awaiting_author");
  });

  it("without a configured model the Arc gate answers 503 and changes nothing", async () => {
    const app = server();
    for (const [path, body] of [["/api/v1/books/ember/arc/chapters/write-next", {}], ["/api/v1/books/ember/write-next", { mode: "arc" }]] as const) {
      const res = await app.request(path, json(body));
      expect(res.status).toBe(503);
      expect(((await res.json()) as Json).error.code).toBe("ARC_MODEL_UNAVAILABLE");
    }
    expect(await arc.loadChapterJob(bookDir, 1)).toBeNull();
  });
});

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { arc } from "@actalk/inkos-core";
import { createStudioServer } from "../api/server.js";

type Json = Record<string, any>;

const leak = "林烬冷冷道：“我是皇族遗孤。”";
const clean = "林烬在后山练剑。苏晚把一枚铜钥匙交给他。";
function script(): Record<number, arc.ScriptedChapter> {
  return {
    3: {
      outline: "夜探藏经阁 门规",
      drafts: [
        { title: "夜色", text: leak, ops: [], claims: {}, citations: [] },
        { title: "夜色", text: clean, ops: [{ op: "character.gain", characterId: "linjin", item: "铜钥匙" }, { op: "hook.resolve", hookId: "jade_origin" }], claims: {}, citations: [] },
      ],
    },
  };
}

describe("Arc Studio API", () => {
  let root: string;
  let bookDir: string;
  let app: ReturnType<typeof createStudioServer>;
  const base = "/api/v1/books/ember/arc";

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "arc-studio-api-"));
    bookDir = join(root, "works", "ember", "source");
    await arc.initTruth(bookDir, arc.sampleTruth());
    app = createStudioServer({} as never, root);
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  async function parkChapter(maxRevisions = 2) {
    const result = await arc.runChapterJob({ bookDir, model: new arc.ScriptedArcModel(script()), style: { bannedWords: [], notes: [] }, maxRevisions }, 3);
    expect(result.job.status).toBe("awaiting_author");
    return result.proposal!.id;
  }
  const post = (path: string, body: unknown = {}) => app.request(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const get = (path: string) => app.request(`${base}${path}`);
  const chapterFile = () => readFile(arc.arcPaths.chapter(bookDir, 3), "utf-8");

  it("approve goes through the core commit path: confirmed → committed, truth advanced, job done", async () => {
    const id = await parkChapter();
    const res = await post(`/proposals/${id}/approve`, { actor: "model", note: "作者确认" });
    const json = await res.json() as Json;
    expect(res.status).toBe(200);
    expect(json.proposal).toMatchObject({ id, status: "committed", commit: { truthRevision: 1 } });
    expect(json.truthRevision).toBe(1);
    expect(json.job).toMatchObject({ stage: "done", status: "done" });
    // The client's actor field is ignored: history records the author.
    expect(json.proposal.history.find((h: Json) => h.to === "confirmed").actor).toBe("author");
    expect(await chapterFile()).toContain("林烬在后山练剑");

    const pipeline = await (await get("/pipeline")).json() as Json;
    expect(pipeline.chapters[0]).toMatchObject({ chapter: 3, stage: "done", status: "done", proposalStatus: "committed", revisions: 1 });
    expect(pipeline.chapters[0].traceSummary.tokens.total).toBe(6000);
    const truth = await (await get("/truth")).json() as Json;
    expect(truth.truth.revision).toBe(1);
    expect(truth.counts).toMatchObject({ resolvedHooks: 1, openHooks: 0 });
  });

  it("nothing is written before approval; blocking conflicts need explicit overrides (422)", async () => {
    const id = await parkChapter(0);
    const list = await (await get("/proposals?status=awaiting_author")).json() as Json;
    expect(list.proposals).toHaveLength(1);
    expect(list.proposals[0]).toMatchObject({ id, isStale: false, auditSummary: { verdict: "needs_author", blockingCodes: ["knowledge_leak"] }, revertEligibility: { canRevert: false, reason: "not_committed" } });
    await expect(chapterFile()).rejects.toMatchObject({ code: "ENOENT" });

    const refused = await post(`/proposals/${id}/approve`, {});
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: { code: "ARC_UNRESOLVED_CONFLICTS", details: { missing: ["knowledge_leak"] } } });
    await expect(chapterFile()).rejects.toMatchObject({ code: "ENOENT" });
    expect((await arc.loadTruth(bookDir)).revision).toBe(0);

    const audits = await (await get("/audits?onlyBlocking=true")).json() as Json;
    expect(audits.reports[0].issues[0]).toMatchObject({ code: "knowledge_leak", severity: "blocker", evidence: expect.arrayContaining([expect.objectContaining({ line: 1 })]) });

    const ok = await post(`/proposals/${id}/approve`, { overrideIssueCodes: ["knowledge_leak"] });
    expect(ok.status).toBe(200);
    expect((await ok.json() as Json).proposal.authorOverrides).toEqual(["knowledge_leak"]);
  });

  it("autoCommit:false confirms without writing; no endpoint commits an unconfirmed proposal", async () => {
    const id = await parkChapter();
    const res = await post(`/proposals/${id}/approve`, { autoCommit: false });
    expect((await res.json() as Json).proposal.status).toBe("confirmed");
    await expect(chapterFile()).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reject ends the chapter job and leaves truth untouched", async () => {
    const id = await parkChapter();
    const res = await post(`/proposals/${id}/reject`, { note: "重写" });
    const json = await res.json() as Json;
    expect(res.status).toBe(200);
    expect(json.proposal.status).toBe("rejected");
    expect(json.job).toMatchObject({ status: "rejected" });
    expect((await arc.loadTruth(bookDir)).revision).toBe(0);
    const again = await post(`/proposals/${id}/approve`, {});
    expect(again.status).toBe(409);
    expect((await again.json() as Json).error.code).toBe("ARC_ILLEGAL_TRANSITION");
  });

  it("undo restores the snapshot and removes the chapter", async () => {
    const id = await parkChapter();
    await post(`/proposals/${id}/approve`, {});
    const detail = await (await get(`/proposals/${id}`)).json() as Json;
    expect(detail.revertEligibility).toEqual({ canRevert: true });
    expect(detail.text).toBe(clean);
    const res = await post(`/proposals/${id}/undo`);
    const json = await res.json() as Json;
    expect(res.status).toBe(200);
    expect(json).toMatchObject({ truthRevision: 0, proposal: { status: "reverted" } });
    await expect(chapterFile()).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("undo after a human edit is blocked with 409 ARC_HUMAN_EDITED", async () => {
    const id = await parkChapter();
    await post(`/proposals/${id}/approve`, {});
    await writeFile(arc.arcPaths.chapter(bookDir, 3), "作者手改过\n", "utf-8");
    const list = await (await get("/proposals")).json() as Json;
    expect(list.proposals[0].revertEligibility).toEqual({ canRevert: false, reason: "human_edited" });
    const res = await post(`/proposals/${id}/undo`);
    expect(res.status).toBe(409);
    const json = await res.json() as Json;
    expect(json.error.code).toBe("ARC_HUMAN_EDITED");
    expect(json.error.details.expectedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await chapterFile()).toBe("作者手改过\n");
    expect((await arc.loadTruth(bookDir)).revision).toBe(1);
  });

  it("maps missing data, bad ids and missing model to contract error codes", async () => {
    expect((await app.request("/api/v1/books/nobook/arc/truth")).status).toBe(404);
    expect(((await (await app.request("/api/v1/books/nobook/arc/truth")).json()) as Json).error.code).toBe("ARC_TRUTH_MISSING");
    expect((await get("/chapters/9/trace")).status).toBe(404);
    expect((await get("/proposals/..%2F..%2Fescape")).status).toBe(400);
    expect((await post("/proposals/ch0003-p9/approve")).status).toBe(404);
    const resume = await post("/chapters/3/resume", { resumeHalted: true });
    expect(resume.status).toBe(503);
    expect(((await resume.json()) as Json).error.code).toBe("ARC_MODEL_UNAVAILABLE");
  });

  it("POST run drives the real-model adapter (mock upstream) to await_author; out-of-order and rate limits map to contract codes", async () => {
    const extraction = JSON.stringify({ ops: [{ op: "hook.resolve", hookId: "jade_origin" }], claims: { reveals: [], itemUses: [] }, citedSettingIds: [] });
    const complete: arc.ArcTextCompleter = async (messages) => {
      const kind = messages[0]!.content.startsWith("你从小说章节中抽取") ? "extract" : messages.at(-1)!.content.includes("大纲，只输出") ? "outline" : "chapter";
      const content = kind === "extract" ? extraction : kind === "outline" ? "- 回收玉佩伏笔" : "# 玉佩\n苏晚说出玉佩来自母亲。";
      return { content, usage: { promptTokens: 800, completionTokens: 200, totalTokens: 1000 } };
    };
    const server = createStudioServer({} as never, root, { arcModel: () => arc.createInkOSArcModel({ complete }) });
    const call = (path: string, body: unknown = {}) => server.request(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

    const outOfOrder = await call("/chapters/5/run");
    expect(outOfOrder.status).toBe(409);
    expect(((await outOfOrder.json()) as Json).error).toMatchObject({ code: "ARC_CHAPTER_OUT_OF_ORDER", details: { nextChapter: 3 } });

    const ok = await call("/chapters/3/run");
    expect(ok.status).toBe(200);
    const json = await ok.json() as Json;
    expect(json.job).toMatchObject({ status: "awaiting_author", stage: "await_author" });
    expect(json.proposal).toMatchObject({ title: "玉佩", status: "awaiting_author" });
    const trace = await (await server.request(`${base}/chapters/3/trace`)).json() as Json;
    expect(trace.tokens).toEqual({ input: 2400, output: 600, total: 3000 });
    await expect(chapterFile()).rejects.toMatchObject({ code: "ENOENT" });

    const limited = createStudioServer({} as never, root, {
      arcModel: () => arc.createInkOSArcModel({ complete: async () => { throw Object.assign(new Error("429 for Bearer sk-test-secret-12345"), { status: 429 }); } }),
    });
    await rm(arc.arcPaths.job(bookDir, 3));
    const res = await limited.request(`${base}/chapters/3/run`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(res.status).toBe(429);
    const text = await res.text();
    expect(JSON.parse(text).error.code).toBe("ARC_MODEL_RATE_LIMITED");
    expect(text).not.toContain("sk-test-secret-12345");
  });

  it("without a configured model service, run and resume answer 503 ARC_MODEL_UNAVAILABLE", async () => {
    for (const path of ["/chapters/3/run", "/chapters/3/resume"]) {
      const res = await post(path, { resumeHalted: true });
      expect(res.status).toBe(503);
      expect(((await res.json()) as Json).error.code).toBe("ARC_MODEL_UNAVAILABLE");
    }
  });

  it("an `arc demo` directory works as a Studio project root (book listed, live Arc data served)", async () => {
    const demoRoot = await mkdtemp(join(tmpdir(), "arc-studio-demo-"));
    try {
      await arc.runArcDemo({ workDir: demoRoot, chapters: 3, log: () => undefined });
      const demoApp = createStudioServer({} as never, demoRoot);
      const books = await (await demoApp.request("/api/v1/books")).json() as Json;
      expect(books.books.map((b: Json) => b.id)).toEqual(["ember-sect"]);
      const pipeline = await (await demoApp.request("/api/v1/books/ember-sect/arc/pipeline")).json() as Json;
      expect(pipeline.chapters.map((c: Json) => `${c.chapter}:${c.status}`)).toEqual(["1:done", "2:done", "3:done"]);
      expect(pipeline.truthRevision).toBe(3);
      const proposals = await (await demoApp.request("/api/v1/books/ember-sect/arc/proposals")).json() as Json;
      expect(proposals.proposals.map((p: Json) => `${p.id}:${p.status}`)).toEqual(["ch0001-p1:committed", "ch0002-p1:reverted", "ch0002-p2:committed", "ch0003-p1:committed"]);
      expect(proposals.proposals.at(-1).revertEligibility).toEqual({ canRevert: false, reason: "human_edited" });
    } finally {
      await rm(demoRoot, { recursive: true, force: true });
    }
  });

  it("resume with an injected model: halted job stays halted under a tight budget (429), resumes with a larger one", async () => {
    const model = new arc.ScriptedArcModel(script());
    const server = createStudioServer({} as never, root, { arcModel: () => model });
    const tight = await arc.runChapterJob({ bookDir, model, style: { bannedWords: [], notes: [] }, budget: { maxTokens: 3000 } }, 3);
    expect(tight.job.status).toBe("halted");
    const call = (body: unknown) => server.request(`${base}/chapters/3/resume`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

    const refused = await call({});
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as Json).error.code).toBe("ARC_JOB_HALTED");
    const stillTight = await call({ resumeHalted: true, budget: { maxTokens: 5000 } });
    expect(stillTight.status).toBe(429);
    const resumed = await call({ resumeHalted: true, budget: { maxTokens: 50000 } });
    expect(resumed.status).toBe(200);
    expect(((await resumed.json()) as Json).job.status).toBe("awaiting_author");
    const trace = await (await server.request(`${base}/chapters/3/trace`)).json() as Json;
    expect(trace.budgetExceeded).toBe(true);
  });
});

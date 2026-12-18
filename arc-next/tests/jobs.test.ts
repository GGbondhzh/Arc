import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ModelRequest } from "../src/engine/models/types.ts";
import { ModelError } from "../src/engine/models/errors.ts";
import { scriptedAnswer } from "../src/engine/models/scripted.ts";
import { findInconsistencies } from "../src/engine/consistency.ts";
import { countChars } from "../src/engine/steps/checks.ts";
import { tidyPlan } from "../src/engine/steps/prompts.ts";
import { CHAPTER, engine, FOUNDATION, founded, product, type EngineOptions } from "./support/jobs.ts";

let dir: string, n = 0;
const open: Array<{ close(): void }> = [];
const make = (o: EngineOptions = {}) => { const e = engine(join(dir, `${n++}`, "arc.db"), o); open.push(e); return e; };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "arc-next-jobs-")); });
afterEach(() => { for (const e of open.splice(0)) e.close(); rmSync(dir, { recursive: true, force: true }); });
const failingOnce = (purpose: string, error: () => Error) => { let left = 1; return (r: ModelRequest) => { if (r.purpose === purpose && left-- > 0) throw error(); return scriptedAnswer(r); }; };

describe("from an empty book to three chapters", () => {
  it("asks the author at every step and records what each chapter changed", async () => {
    const e = make(), book = e.store.createBook("渡口").id;
    await expect(async () => e.run(book, CHAPTER)).rejects.toMatchObject({ code: "INVALID" });
    const foundation = await e.run(book, FOUNDATION);
    expect(foundation.job).toMatchObject({ status: "ready", proposalStatus: "awaiting_author" });
    expect(e.store.facts(book).entities).toEqual([]);
    expect(() => e.runner.start(book, CHAPTER)).toThrow(/还在等你决定/);
    e.accept(foundation.job.proposalId!);
    expect(() => e.runner.start(book, FOUNDATION)).toThrow(/已经有建书设定/);

    for (const number of [1, 2, 3]) {
      const done = await e.run(book, CHAPTER);
      expect(done.job).toMatchObject({ status: "ready", chapter: number, error: null });
      const reviews = ["review.character", "review.hook", "review.timeline", "review.style"];
      expect(done.steps.map((s) => s.name)).toEqual(["localize", "plan", "context", "draft", "verify", ...(number === 2 ? ["revise"] : []), "extract", "verify", ...reviews, "propose"]);
      expect(done.reviews.map((r) => [r.dimension, r.status, r.findings, r.discarded])).toEqual([["character", "checked", 0, 0], ["hook", "checked", 0, 0], ["timeline", "checked", 0, 0], ["style", "checked", 1, 1]]);
      expect(e.store.chapters(book)).toHaveLength(number - 1);
      const { evidence, content } = e.store.proposalDetail(done.job.proposalId!);
      expect(evidence!.issues.filter((i) => i.level === "should_fix")).toEqual([]);
      expect(countChars(content.chapter!.text!)).toBeGreaterThanOrEqual(600);
      expect(content.changes.filter((c) => c.kind !== "summary").every((c) => c.quote && content.chapter!.text!.includes(c.quote))).toBe(true);
      expect(evidence!.gaps).toEqual(number === 1 ? ["潮信表"] : []);
      if (number > 1) expect(evidence!.citations).toContainEqual(expect.objectContaining({ source: "chapter", id: String(number - 1) }));
      expect(e.accept(done.job.proposalId!)).toBe(number + 1);
    }
    const body = (key: string) => e.store.entityMap(book).current.get(key)?.body;
    expect(body("hook/old_map")).toMatchObject({ status: "resolved", plantedChapter: 0 });
    expect(body("item/chart")).toMatchObject({ holderId: "suwan" });
    expect(body("knowledge/linjin-sunk_ship")).toMatchObject({ sinceChapter: 3 });
    expect(body("character/acheng")).toMatchObject({ name: "阿成" });
    expect([1, 2, 3].map((c) => body(`summary/ch-${c}`))).not.toContain(undefined);
    expect(findInconsistencies(e.raw)).toEqual([]);
    expect(e.sent).toHaveLength(2 + 3 * (1 + 3 + 4) + 1);
  });

  it("gives steps a connection that cannot write", async () => {
    const e = make(), book = e.store.createBook("书").id;
    expect(() => (e.reads as unknown as { db: { exec(s: string): void } }).db.exec(`INSERT INTO books (id,title) VALUES ('x','x')`)).toThrow(/readonly/);
    expect(() => e.runner.start(book, { ...FOUNDATION }) && e.runner.start(book, FOUNDATION)).toThrow(/没完成的写作任务/);
    await Promise.all(e.jobs.jobs(book).map((j) => e.runner.settled(j.id)));
  });
});

describe("continuing after a failure", () => {
  it.each(["localize", "plan", "draft", "extract", "revise"])("%s fails: finished steps are reused and the result is the same", async (purpose) => {
    const good = make(), expected = product(good, (await good.run(await founded(good, 1), CHAPTER)).job.proposalId!);
    const e = make(), book = await founded(e, 1);
    e.sent.length = 0;
    const f = engine(join(dir, `${n - 1}`, "arc.db"), { answer: failingOnce(purpose, () => new ModelError("RATE_LIMITED", "usage limit")) }); open.push(f);
    const failed = await f.run(book, CHAPTER);
    expect(failed.job).toMatchObject({ status: "failed", step: purpose, error: { code: "RATE_LIMITED" }, outcomeUnknown: false });
    const before = f.sent.length;
    const done = await f.resume(failed.job.id);
    expect(done.job.status).toBe("ready");
    expect(product(f, done.job.proposalId!)).toEqual(expected);
    expect(f.sent.length).toBe(5 + 4 + 1);
    expect(f.sent[before]).toBe(purpose);
  });

  it("keeps the draft when extraction cannot be repaired", async () => {
    let bad = 2;
    const e = make({ answer: (r) => (r.purpose === "extract" && bad-- > 0 ? { text: "不是 JSON" } : scriptedAnswer(r)) }), book = await founded(e);
    const failed = await e.run(book, CHAPTER);
    expect(failed.job.error?.code).toBe("BAD_OUTPUT");
    expect(failed.draft!.text.length).toBeGreaterThan(500);
    e.sent.length = 0;
    const done = await e.resume(failed.job.id);
    expect(e.sent).toEqual(["extract", "review.character", "review.hook", "review.timeline", "review.style"]);
    expect(done.draft).toEqual(failed.draft);
  });

  it("sends bad extractions back once with the reason", async () => {
    const prompts: string[] = [];
    const e = make({ answer: (r) => {
      const a = scriptedAnswer(r);
      if (r.purpose !== "extract") return a;
      prompts.push(r.prompt);
      if (prompts.length > 1) return a;
      const x = structuredClone(a.structured) as { ops: object[] };
      x.ops.push({ op: "item.move", id: "ghost", holderId: "linjin", quote: "这句话不在正文里" });
      return { text: "", structured: x };
    } });
    expect((await e.run(await founded(e), CHAPTER)).job.status).toBe("ready");
    expect(prompts[1]).toMatch(/引文在正文里找不到/);
    expect(prompts[1]).toMatch(/item\/ghost 不存在/);
  });

  it("never repeats a request with an unknown outcome unless the author agrees", async () => {
    const e = make({ answer: failingOnce("draft", () => new ModelError("TIMEOUT", "超时", { outcomeUnknown: true, charged: 9000 })) }), book = await founded(e);
    const stopped = await e.run(book, CHAPTER);
    expect(stopped.job).toMatchObject({ status: "failed", outcomeUnknown: true });
    expect(stopped.calls.at(-1)).toMatchObject({ status: "unknown", charged: 9000 });
    const sent = e.sent.length;
    expect(() => e.runner.resume(stopped.job.id, false)).toThrow(/重复计费/);
    expect(e.sent.length).toBe(sent);
    expect((await e.resume(stopped.job.id, true)).job.status).toBe("ready");
  });

  it("stops on request, and can be continued or discarded", async () => {
    const e = make({ delayMs: 40 }), book = await founded(e);
    const { id } = e.runner.start(book, CHAPTER);
    await new Promise((r) => setTimeout(r, 55));
    e.runner.stop(id);
    expect(() => e.runner.resume(id, true)).toThrow(/不能继续/);
    await e.runner.settled(id);
    expect(e.jobs.view(id)).toMatchObject({ status: "interrupted", error: { code: "STOPPED" } });
    expect((await e.resume(id, true)).job.status).toBe("ready");
    e.store.reject(e.jobs.view(id).proposalId!, "不满意");
    const second = e.runner.start(book, CHAPTER).id;
    await new Promise((r) => setTimeout(r, 10));
    e.runner.stop(second); await e.runner.settled(second);
    e.jobs.discard(second);
    expect(e.jobs.view(second).status).toBe("cancelled");
    expect(e.store.chapters(book)).toEqual([]);
  });

  it("plans again when what it was based on changed in between", async () => {
    const e = make({ answer: failingOnce("draft", () => new ModelError("RATE_LIMITED", "limit")) }), book = await founded(e);
    const failed = await e.run(book, CHAPTER);
    e.store.saveReference({ bookId: book, title: "渡口志", text: "林烬的父亲在账房留下过一本手札。" });
    e.sent.length = 0;
    expect((await e.resume(failed.job.id)).job.status).toBe("ready");
    expect(e.sent.slice(0, 3)).toEqual(["plan", "draft", "extract"]);
  });
});

describe("planning", () => {
  it("fixes unknown ids and extra scenes itself instead of paying for a second plan", async () => {
    const answer = (r: ModelRequest) => {
      const a = scriptedAnswer(r);
      if (r.purpose !== "plan") return a;
      const p = a.structured as { title: string; scenes: Array<{ place: string; characterIds: string[]; objective: string; obstacle: string; turn: string }>; hooks: Array<{ id: string; action: string; how: string }> };
      const extra = { place: "码头", characterIds: ["linjin", "stranger"], objective: "追上黑衣人", obstacle: "人太多", turn: "跟丢了" };
      const plan = { ...p, scenes: [...p.scenes.map((x) => ({ ...x, characterIds: [...x.characterIds, "ghost"] })), extra, { ...extra, place: "船坞" }], hooks: [...p.hooks, { id: "new_mystery", action: "advance", how: "黑衣人留下铜钱" }] };
      return { text: JSON.stringify(plan), structured: plan };
    };
    const e = make({ answer }), book = await founded(e);
    e.sent.length = 0;
    const done = await e.run(book, CHAPTER);
    expect(done.job.error).toBe(null);
    expect(e.sent.filter((s) => s === "plan")).toHaveLength(1);
    const draft = e.sentRequests.find((r) => r.purpose === "draft")!.prompt;
    expect(draft).toContain("跟丢了；");
    expect(draft).not.toContain("ghost");
    expect(draft).not.toContain("new_mystery");
  });

  it("takes the outline's working title when the plan's title is not Chinese", () => {
    const base = { title: "The Corner", goal: "g", scenes: [{ place: "p", characterIds: ["a"], objective: "o", obstacle: "b", turn: "t" }], hooks: [], endState: "e", needs: [], avoid: [] };
    expect(tidyPlan(base, { maxScenes: 3, known: () => true, title: "缺角" }).title).toBe("缺角");
    expect(tidyPlan(base, { maxScenes: 3, known: () => true }).title).toBe("The Corner");
  });

  it("still asks again when no character in a scene is known", async () => {
    let plans = 0;
    const answer = (r: ModelRequest) => {
      const a = scriptedAnswer(r);
      if (r.purpose !== "plan" || plans++ > 0) return a;
      const p = a.structured as { scenes: Array<{ characterIds: string[] }> };
      const plan = { ...p, scenes: p.scenes.map((x) => ({ ...x, characterIds: ["ghost"] })) };
      return { text: JSON.stringify(plan), structured: plan };
    };
    const e = make({ answer }), book = await founded(e);
    e.sent.length = 0;
    expect((await e.run(book, CHAPTER)).job.status).toBe("ready");
    expect(e.sent.filter((s) => s === "plan")).toHaveLength(2);
  });
});

describe("budget", () => {
  it.each(["call", "job", "day"] as const)("a request over the %s limit is never sent, and raising the limit continues the job", async (kind) => {
    const e = make(), book = await founded(e);
    e.sent.length = 0;
    e.limits({ call: kind === "call" ? 5_000 : 400_000, job: kind === "job" ? 10_000 : 1_000_000, day: kind === "day" ? 10_000 : 2_000_000 });
    const before = e.ledger.used();
    const refused = await e.run(book, CHAPTER);
    expect(refused.job).toMatchObject({ status: "failed", error: { code: "BUDGET" }, outcomeUnknown: false });
    expect(refused.job.error!.message).toMatch(/没有发出/);
    expect(refused.calls.at(-1)).toMatchObject({ status: "refused", charged: 0 });
    const ok = refused.calls.filter((c) => c.status === "ok");
    expect(e.sent).toEqual(ok.map((c) => c.step));
    expect(e.ledger.used() - before).toBe(ok.reduce((sum, c) => sum + c.charged, 0));
    e.limits({});
    expect((await e.resume(refused.job.id)).job.status).toBe("ready");
  });

  it("stops at the shared trial cap", async () => {
    const e = make({ cap: 18_000 }), book = await founded(e);
    const r = await e.run(book, CHAPTER);
    expect(r.job.error?.code).toBe("QUOTA_CAP");
    expect(e.ledger.used()).toBeLessThanOrEqual(18_000);
  });

  it("holds the job limit wherever it falls", async () => {
    const e = make(), book = await founded(e, 1);
    const stoppedAt = new Set<string>();
    for (let job = 10_000; job <= 40_000; job += 2_000) {
      e.limits({ job });
      const r = await e.run(book, CHAPTER);
      expect(r.job.tokens).toBeLessThanOrEqual(job);
      expect(r.calls.filter((c) => c.status === "ok").reduce((sum, c) => sum + c.charged, 0)).toBe(r.job.tokens);
      stoppedAt.add(r.job.status === "ready" ? "ready" : r.job.step!);
      if (r.job.status === "ready") e.store.reject(r.job.proposalId!, ""); else e.jobs.discard(r.job.id);
    }
    expect([...stoppedAt]).toEqual(expect.arrayContaining(["plan", "draft", "ready"]));
  });
});

describe("sources that change", () => {
  it("makes the author look again before confirming, and lists written chapters a changed setting affects", async () => {
    const e = make(), book = await founded(e);
    const ref = e.store.saveReference({ bookId: book, title: "账房旧例", text: "林烬与苏晚初见于账房，账房入夜不点灯。" });
    const one = await e.run(book, CHAPTER), proposalId = one.job.proposalId!;
    expect(e.store.proposalDetail(proposalId).evidence!.citations.filter((c) => c.stale)).toEqual([]);
    e.store.saveReference({ id: ref.id, bookId: book, title: "账房旧例", text: "账房彻夜点灯。" });
    const { contentHash, evidence } = e.store.proposalDetail(proposalId);
    expect(evidence!.citations.filter((c) => c.stale)).toMatchObject([{ source: "reference", id: ref.id, version: 1 }]);
    expect(() => e.store.confirm(proposalId, contentHash)).toThrow(/依据后来改过/);
    expect(e.store.chapters(book)).toEqual([]);
    e.store.confirm(proposalId, contentHash, { acknowledgeStale: true });
    expect(e.store.affectedChapters(book)).toMatchObject([{ number: 1, sources: [{ id: ref.id, usedVersion: 1, currentVersion: 2 }] }]);

    const rules = e.store.facts(book).entities.find((x) => x.id === "rules")!;
    e.accept(e.store.createProposal(book, { title: "改书规", chapter: null, changes: [{ kind: "setting", id: "rules", expectVersion: 1, body: { ...(rules.body as { title: string; body: string; keywords: string[] }), body: "潮期每月五天" } }] }, "author").id);
    expect(e.store.affectedChapters(book)[0]!.sources.map((s) => s.id).sort()).toEqual([ref.id, "setting/rules"].sort());
  });

  it("notices an edit to the previous chapter, and keeps the evidence when a proposal is refreshed", async () => {
    const e = make(), book = await founded(e, 1);
    const two = (await e.run(book, CHAPTER)).job;
    const one = e.store.chapter(book, 1).current;
    e.store.editChapter(book, 1, one.rev, one.title, `${one.text}\n他改了主意。`);
    expect(() => e.accept(two.proposalId!)).toThrow(/依据后来改过/);
    e.accept(e.store.createProposal(book, { title: "加设定", chapter: null, changes: [{ kind: "setting", id: "lamp", expectVersion: 0, body: { title: "灯", body: "灯", keywords: [] } }] }, "author").id);
    const fresh = e.store.refresh(two.proposalId!);
    expect(e.jobs.view(two.id)).toMatchObject({ proposalId: fresh.id, proposalStatus: "awaiting_author" });
    expect(e.store.proposalDetail(fresh.id).evidence!.citations.some((c) => c.stale)).toBe(true);
    expect(findInconsistencies(e.raw)).toEqual([]);
  });
});

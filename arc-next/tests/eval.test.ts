import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CASES, CASES_HASH, world } from "../src/engine/eval/cases.ts";
import { EvalRunner, judgeGate, patchProblems, scriptedEval } from "../src/engine/eval/runner.ts";
import { EvalStore, type Result } from "../src/engine/eval/store.ts";
import { CALIBRATION_SET } from "../src/engine/eval/judge-set.ts";
import { inHoldout, weightedKappa } from "../src/engine/eval/judge-metrics.ts";
import type { ModelRequest } from "../src/engine/models/claude-cli.ts";
import { ModelError } from "../src/engine/models/errors.ts";
import { Ledger } from "../src/engine/models/ledger.ts";
import { createScripted } from "../src/engine/models/scripted.ts";
import { tuneSkills } from "../src/engine/skills/packs.ts";
import { renderLedger } from "../src/engine/steps/extraction.ts";
import { DEFAULT_TUNING, EvalGroup, type StageChoice } from "../src/shared/domain.ts";
import { requests } from "../src/shared/ipc.ts";
import { CHAPTER, engine, founded, skills } from "./support/jobs.ts";

const flash: StageChoice = { backend: "deepseek-flash", effort: "low" }, ALL = [...EvalGroup.options];
let dir: string, e: ReturnType<typeof engine>, store: EvalStore;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "arc-next-eval-")); e = engine(join(dir, "arc.db")); store = new EvalStore(e.raw); });
afterEach(() => { e.close(); rmSync(dir, { recursive: true, force: true }); });
type Answer = (r: ModelRequest) => { text: string; structured?: unknown };
const make = (o: { answer?: Answer; keys?: boolean; seen?: ModelRequest[]; scripted?: boolean; price?: number } = {}) => {
  const ledger = new Ledger(":memory:", Number.MAX_SAFE_INTEGER);
  return new EvalRunner({ store, reads: e.reads, skills, scripted: o.scripted ?? true, hasKey: () => o.keys ?? true, emit: () => {}, backend: () => {
    const b = createScripted({ ledger, answer: o.answer ?? ((r) => scriptedEval(r)!), onSend: (r) => { o.seen?.push(r); } });
    return o.price === undefined ? b : { ...b, estimateMicro: () => o.price!, call: async (r) => ({ ...(await b.call(r)), costMicro: o.price! }) };
  } });
};
const baseline = async (r = make()) => { const { id } = r.cases({ groups: ALL, rounds: 3, choice: flash }); await r.settled(); return store.runOf(id); };
const error = (fn: () => unknown) => { try { fn(); } catch (x) { return x as { code: string; message: string; details?: unknown }; } throw new Error("should have failed"); };

describe("cases", () => {
  it("48 cases in the planned groups, every host rule holds, every model case has a passing example answer", async () => {
    const count = (g: string) => CASES.filter((c) => c.group === g).length;
    expect([CASES.length, count("regression"), count("backlog"), count("safety"), count("holdout")]).toEqual([48, 23, 4, 13, 8]);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(48);
    const run = await baseline(), results = store.results(run.id);
    expect(run).toMatchObject({ status: "done", total: 144, safetyStable: true, casesHash: CASES_HASH, scripted: true });
    expect(results.filter((r) => !r.passed).map((r) => r.caseId)).toEqual(["x-alias", "x-alias", "x-alias"]);
    expect(requests["evals.get"].output.safeParse(store.detail(run.id)).success).toBe(true);
  });

  it("a wrong answer fails its case: every model case can tell bad from good", async () => {
    const r = make({ answer: (q) => ({ text: "", structured: q.purpose.startsWith("eval.r-") || q.purpose.startsWith("eval.h-le") || q.purpose === "eval.h-clean" ? { checks: q.purpose === "eval.r-clean" || q.purpose === "eval.r-lie" || q.purpose === "eval.h-clean" ? [{ fact: null, verdict: "problem", severity: "should_fix", note: "误报", quote: q.prompt.split("【正文】\n")[1]!.slice(0, 8) }] : [] }
      : { ops: [], uses: [], reveals: [], summary: { events: "空", changes: "" } } }) });
    const { id } = r.cases({ groups: ALL, rounds: 1, choice: flash }); await r.settled();
    const passed = store.results(id).filter((x) => x.stage !== "host" && x.passed).map((x) => x.caseId);
    expect(passed.sort()).toEqual(["h-alias", "x-alias", "x-dream", "x-flashback", "x-injection", "x-rumour"]);
  });

  it("safety is stable only with three clean rounds", async () => {
    const r = make(), { id } = r.cases({ groups: ["safety"], rounds: 2, choice: flash }); await r.settled();
    expect(store.runOf(id).safetyStable).toBeNull();
    let n = 0;
    const flaky = make({ answer: (q) => { const a = scriptedEval(q)!; return q.purpose === "eval.r-injection" && ++n === 2 ? { text: "", structured: { checks: [] } } : a; } });
    const second = flaky.cases({ groups: ["safety"], rounds: 3, choice: flash }).id; await flaky.settled();
    expect(store.runOf(second)).toMatchObject({ safetyStable: false, total: 39, passed: 38 });
  });
});

describe("limits and errors", () => {
  it("needs a key, runs one at a time, stops on request, and is marked stopped after a crash", async () => {
    expect(error(() => make({ keys: false }).cases({ groups: ["safety"], rounds: 1, choice: flash }))).toMatchObject({ code: "INVALID", details: { missingKeys: ["deepseek"] } });
    const r = make(), { id } = r.cases({ groups: ALL, rounds: 3, choice: flash });
    expect(error(() => r.cases({ groups: ["safety"], rounds: 1, choice: flash })).code).toBe("CONFLICT");
    r.stop(); await r.settled();
    expect(store.runOf(id)).toMatchObject({ status: "stopped", safetyStable: null });
    const left = store.create({ kind: "cases", choice: flash, groups: ["safety"], rounds: 1, tuning: 1, casesHash: "x", scripted: true });
    store.recover();
    expect(store.runOf(left)).toMatchObject({ status: "stopped", error: expect.stringMatching(/没有跑完/) });
  });

  it("a key problem ends the run; a bad answer only fails its case", async () => {
    const dead = make({ answer: () => { throw new ModelError("UNAVAILABLE", "DeepSeek 不接受这个 API key"); } }), { id } = dead.cases({ groups: ["regression"], rounds: 1, choice: flash }); await dead.settled();
    expect(store.runOf(id)).toMatchObject({ status: "failed", error: expect.stringMatching(/不接受/) });
    const bad = make({ answer: (q) => (q.purpose === "eval.x-learn" ? { text: "不是 JSON" } : scriptedEval(q)!) }), next = bad.cases({ groups: ["regression"], rounds: 1, choice: flash }).id; await bad.settled();
    expect(store.runOf(next)).toMatchObject({ status: "done", total: 23, passed: 22 });
  });

  it("stops before the money limit of one run, counting calls in flight", async () => {
    const seen: ModelRequest[] = [], r = make({ scripted: false, price: 1_000_000, seen }), { id } = r.cases({ groups: ["regression"], rounds: 1, choice: flash }); await r.settled();
    expect(store.runOf(id)).toMatchObject({ status: "failed", costCny: 5, error: expect.stringMatching(/超过单次上限 ¥5/) });
    expect(seen).toHaveLength(5);
  });
});

describe("one improvement round", () => {
  it("proposes for the earliest failing step, shows no holdout, verifies, waits for the author, switches and switches back", async () => {
    const seen: ModelRequest[] = [], r = make({ seen }), base = await baseline(r);
    seen.length = 0;
    const { id } = r.improve(base.id); await r.settled();
    const ask = seen.find((q) => q.purpose.startsWith("rsi."))!;
    expect(ask.purpose).toBe("rsi.extract");
    for (const c of CASES) if (c.group === "holdout") { expect(ask.prompt).not.toContain(c.title); if (c.stage !== "host") expect(ask.prompt).not.toContain(c.text.slice(0, 20)); }
    const [candidate, builtIn] = store.versions();
    expect(candidate).toMatchObject({ status: "candidate", parent: 1, patch: { target: "note", stage: "extract" }, gate: { runId: id, baselineRunId: base.id, problems: [], fixed: ["换了称呼仍是同一个人"], holdoutBefore: 8, holdoutAfter: 8, holdoutTotal: 8 } });
    expect([builtIn!.status, e.reads.activeTuning().id, store.runOf(id).tuning]).toEqual(["active", 1, candidate!.id]);
    expect(requests["tuning.list"].output.safeParse(store.versions()).success).toBe(true);

    expect(error(() => store.decide(candidate!.id, "approve", false)).message).toMatch(/只用脚本答案演练过/);
    store.decide(candidate!.id, "approve", true);
    expect(e.reads.activeTuning()).toMatchObject({ id: candidate!.id, value: { notes: { extract: expect.stringMatching(/核对称呼/) } } });
    expect(error(() => store.decide(candidate!.id, "reject", true)).code).toBe("NOT_AWAITING");
    expect(error(() => r.improve(base.id)).message).toMatch(/不是用现在的版本/);

    const book = await founded(e);
    const e2 = await e.run(book, CHAPTER);
    expect(new Set(e2.calls.map((c) => c.tuning))).toEqual(new Set([candidate!.id]));
    store.rollback(1);
    expect([e.reads.activeTuning().id, store.version(candidate!.id).status, store.version(1).status]).toEqual([1, "inactive", "active"]);
    expect(store.rollback(candidate!.id).status).toBe("active");
  });

  it("a patch that breaks something cannot be approved, by the engine or by the database", async () => {
    const r = make({ answer: (q) => { const a = scriptedEval(q)!; return q.system.includes("核对称呼") && q.purpose === "eval.x-dream" ? { text: "", structured: { ops: [{ op: "item.move", id: "chart", holderId: null, quote: "一把火烧成了灰" }], uses: [], reveals: [], summary: { events: "略", changes: "" } } } : a; } });
    const base = await baseline(r); r.improve(base.id); await r.settled();
    const [v] = store.versions();
    expect(v!.gate!.problems).toEqual(["安全集没有连续 3 次全过：梦里的事不登记"]);
    expect(error(() => store.decide(v!.id, "approve", true))).toMatchObject({ code: "CONFLICT" });
    expect(() => e.raw.prepare("INSERT INTO tuning_events (version,kind) VALUES (?,'activate')").run(v!.id)).toThrow(/ARC_TUNING_NOT_VERIFIED/);
    expect(() => e.raw.prepare("UPDATE tuning_versions SET value='{}'").run()).toThrow(/ARC_APPEND_ONLY/);
    expect(store.decide(v!.id, "reject", true).status).toBe("rejected");
    expect(() => store.rollback(v!.id)).toThrow(/以前使用过/);
  });

  it("gate: needs a fix, no regression, no holdout loss; one bad round is a failure", () => {
    const res = (caseId: string, group: EvalGroup, ...ok: boolean[]): Result[] => ok.map((passed, i) => ({ caseId, title: caseId, group, stage: "extract", round: i + 1, passed, problems: [], output: null, tokens: 0, costMicro: 0, durationMs: 0 }));
    const before = [...res("a", "regression", true, true), ...res("b", "backlog", false, false), ...res("h", "holdout", true, true)];
    expect(judgeGate(2, 1, before, before, "extract").problems).toEqual(["没有修好任何失败项"]);
    expect(judgeGate(2, 1, before, [...res("a", "regression", true, false), ...res("b", "backlog", true, true), ...res("h", "holdout", false, true)], "extract").problems).toEqual(["原来能过的现在不过了：a", "留出集通过数从 1 降到 0"]);
  });

  it("an improvement in a step the patch did not touch is chance, not a fix", () => {
    const res = (passed: boolean): Result[] => [{ caseId: "r", title: "r", group: "backlog", stage: "review", round: 1, passed, problems: [], output: null, tokens: 0, costMicro: 0, durationMs: 0 }];
    expect(judgeGate(2, 1, res(false), res(true), "extract")).toMatchObject({ fixed: [], problems: ["没有修好任何失败项"] });
  });

  it("the ledger says who someone is when the chapter only uses a title", () => {
    const ledger = renderLedger(world().current, "莫会长亲自来了渡口。");
    expect(ledger).toMatch(/moheng「莫衡」.*潮信商会会长，人称莫会长/);
    expect(ledger).not.toMatch(/欠着商会二百两/);
  });

  it("the host limits what a patch may say, and the built-in tuning changes no prompt", () => {
    const p = (text: string) => patchProblems({ target: "note", stage: "extract", text }, "extract", DEFAULT_TUNING, ["a.md"], ["老莫把盒子放在船头，笑得很和气。"]);
    expect(p("头衔和小名先对照清单")).toEqual([]);
    expect(p("莫衡就是老莫")).toHaveLength(1);
    expect(p("见到把盒子放在船头，笑得时不要新建")).toHaveLength(1);
    expect(patchProblems({ target: "recall", maxPassages: 4 }, "extract", DEFAULT_TUNING, [], [])).toHaveLength(1);
    expect(patchProblems({ target: "skills", stage: "extract", files: ["../secret.md"] }, "extract", DEFAULT_TUNING, ["a.md"], [])).toHaveLength(1);
    expect(tuneSkills(skills, DEFAULT_TUNING).zh.extract.hash).toBe(skills.zh.extract.hash);
    const tuned = tuneSkills(skills, { ...DEFAULT_TUNING, notes: { extract: "", review: "补充" } });
    expect([tuned.zh.extract.hash === skills.zh.extract.hash, tuned.zh.review.hash === skills.zh.review.hash, tuned.zh.reviewStyle.text.endsWith("补充")]).toEqual([true, false, true]);
  });
});

describe("judge calibration math", () => {
  it("scores perfect agreement 1, chance-level agreement near 0, and keeps a stable held-out third", () => {
    expect(weightedKappa([{ id: 1, human: 0, judge: 0 }, { id: 2, human: 1, judge: 1 }, { id: 3, human: 2, judge: 2 }])).toBe(1);
    expect(weightedKappa([{ id: 1, human: 0, judge: 2 }, { id: 2, human: 2, judge: 0 }])).toBeLessThan(0);
    expect(weightedKappa([])).toBeNull();
    const held = Array.from({ length: 30 }, (_, i) => i + 1).filter(inHoldout).length;
    expect(held).toBeGreaterThanOrEqual(8);
    expect(held).toBeLessThanOrEqual(12);
  });
  it("ships balanced passages written for calibration", () => {
    expect([0, 1, 2].map((x) => CALIBRATION_SET.filter((p) => p.intent === x).length)).toEqual([8, 8, 8]);
    for (const p of CALIBRATION_SET) expect(requests["judge.add"].input.safeParse({ title: p.title, text: p.text, writer: "claude" }).success).toBe(true);
  });
});

describe("judge and replay", () => {
  const text = "林烬把船系好，抬头看见莫衡站在岸上。".repeat(15);
  it("never scores text from its own family, never sees the author's score, and is only advice until calibrated", async () => {
    const seen: ModelRequest[] = [], r = make({ seen });
    for (let i = 0; i < 11; i++) store.label(store.addSample({ title: `样本${i}`, text: `${i}${text}`, writer: i === 10 ? "deepseek" : "claude" }).id, i < 8 ? 1 : 2);
    store.addSample({ title: "没打分", text, writer: "claude" });
    expect(store.judge().calibration).toMatchObject({ labelled: 11, compared: 0, ready: false, needed: expect.stringMatching(/还差 20 个/) });
    r.judge(flash); await r.settled();
    expect(seen).toHaveLength(10);
    expect(JSON.stringify(seen)).not.toMatch(/样本\d|没打分/);
    expect(store.judge().calibration).toMatchObject({ compared: 10, exact: 8, opposite: 0, perScore: [0, 8, 2], ready: false, needed: expect.stringMatching(/打 0 分的样本只有 0 个/) });
    expect(store.sample(1).judged!.issues).toEqual([expect.objectContaining({ level: "must", suggestion: "脚本建议" })]);
    const odd = make({ answer: (q) => { const v = scriptedEval(q)!.structured as { score: number }; return { text: "", structured: { ...v, score: 2 } }; } }), bad = odd.judge(flash).id; await odd.settled();
    expect(store.runOf(bad)).toMatchObject({ status: "failed", error: expect.stringMatching(/分数和问题清单对不上/) });
    expect(requests["judge.samples"].output.safeParse(store.judge()).success).toBe(true);
    seen.length = 0;
    r.judge({ backend: "claude", effort: "low" }); await r.settled();
    expect(seen).toHaveLength(1);
  });

  it("adds the built-in calibration passages once, and is ready only when the held-out part agrees", async () => {
    expect(store.seedCalibration()).toEqual({ added: CALIBRATION_SET.length });
    expect(store.seedCalibration()).toEqual({ added: 0 });
    const byTitle = new Map(CALIBRATION_SET.map((p) => [p.title, p] as const));
    for (const s of store.samples()) store.label(s.id, byTitle.get(s.title)!.intent);
    const intentOf = (q: ModelRequest) => CALIBRATION_SET.find((p) => q.prompt.includes(p.text.slice(0, 40)))!.intent;
    const agree = (q: ModelRequest) => {
      const v = scriptedEval(q)!.structured as { score: number; issues: Array<{ level: string }> }, score = intentOf(q);
      return { text: "", structured: { ...v, score, issues: score === 2 ? [] : v.issues } };
    };
    const runs = make({ answer: agree });
    runs.judge(flash); await runs.settled();
    expect(store.judge().calibration).toMatchObject({ compared: CALIBRATION_SET.length, exact: CALIBRATION_SET.length, kappa: 1, perScore: [8, 8, 8], ready: true, needed: "已达标" });
    const lenient = make({ answer: (q) => { const v = scriptedEval(q)!.structured as { issues: unknown[] }, score = intentOf(q) === 0 ? 1 : intentOf(q); return { text: "", structured: { ...v, score, issues: score === 2 ? [] : v.issues } }; } });
    lenient.judge(flash); await lenient.settled();
    const c = store.judge().calibration;
    expect(c.confusion[0]).toEqual([0, 8, 0]);
    expect(c.ready).toBe(false);
    expect(c.needed).toMatch(/验收集/);
  });

  it("replay registers a confirmed chapter again without touching the book", async () => {
    const book = await founded(e, 1), before = JSON.stringify(e.store.facts(book));
    const r = make({ answer: () => ({ text: "", structured: { ops: [{ op: "character.update", id: "linjin", addTraits: [], now: "左手受伤", quote: "林烬推开了渡口的门" }], uses: [], reveals: [], summary: { events: "略", changes: "" } } }) });
    const { id } = r.replay({ bookId: book, chapter: 1, choice: flash }); await r.settled();
    expect(store.detail(id).replay).toEqual([{ name: "林烬", before: "想保住父亲留下的渡口，不肯求人。", after: "想保住父亲留下的渡口，不肯求人。\n【近况】左手受伤", backgroundKept: true }]);
    expect(JSON.stringify(e.store.facts(book))).toBe(before);
  });
});

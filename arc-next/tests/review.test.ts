import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lostNames } from "../src/engine/context/localize.ts";
import { openWriter } from "../src/engine/db/open.ts";
import { SCHEMA, SCHEMA_V3 } from "../src/engine/db/schema.ts";
import type { EntityRow } from "../src/engine/domain/changes.ts";
import { JobRunner } from "../src/engine/jobs/runner.ts";
import type { ModelRequest } from "../src/engine/models/claude-cli.ts";
import { ModelError } from "../src/engine/models/errors.ts";
import { createScripted, scriptedAnswer } from "../src/engine/models/scripted.ts";
import { Store } from "../src/engine/store.ts";
import { countChars, stateChecks, textChecks } from "../src/engine/steps/checks.ts";
import type { Extraction } from "../src/engine/steps/extraction.ts";
import { applyEdits, type ChapterPlan } from "../src/engine/steps/prompts.ts";
import { mergeReviews } from "../src/engine/steps/review.ts";
import { DEFAULT_SETTINGS, effortFor, Settings, STAGES, type Body, type Kind } from "../src/shared/domain.ts";
import { CHAPTER, engine, FOUNDATION, founded, skills, type EngineOptions } from "./support/jobs.ts";

let dir: string, n = 0;
const open: Array<{ close(): void }> = [];
const make = (o: EngineOptions = {}) => { const e = engine(join(dir, `${n++}`, "arc.db"), o); open.push(e); return e; };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "arc-next-review-")); });
afterEach(() => { for (const e of open.splice(0)) e.close(); rmSync(dir, { recursive: true, force: true }); });
const changed = (purpose: string, edit: (value: never, r: ModelRequest) => void) => (r: ModelRequest) => {
  const a = scriptedAnswer(r);
  if (r.purpose !== purpose) return a;
  const value = structuredClone(a.structured); edit(value as never, r);
  return { text: JSON.stringify(value), structured: value };
};

describe("rules", () => {
  const entity = <K extends Kind>(kind: K, id: string, body: Body<K>): [string, EntityRow] => [`${kind}/${id}`, { kind, id, version: 1, body } as unknown as EntityRow];
  const hook = (due: number | null, status: Body<"hook">["status"] = "open"): Body<"hook"> => ({ description: "海图缺角", status, plantedChapter: 0, dueByChapter: due, note: "" });
  const plan = (o: Partial<ChapterPlan> = {}): ChapterPlan => ({ title: "章", goal: "", scenes: [], hooks: [], endState: "", needs: [], avoid: [], ...o });
  const report = (o: Partial<Extraction> = {}): Extraction => ({ ops: [], uses: [], reveals: [], summary: { events: "", changes: "" }, ...o });
  const base = new Map([
    entity("character", "lin", { name: "赵横", traits: [], notes: "" }), entity("character", "su", { name: "苏晚", traits: [], notes: "" }),
    entity("secret", "ship", { description: "船是凿沉的" }), entity("item", "chart", { name: "海图", holderId: "su" }),
    entity("event", "d5", { day: 5, chapter: 4, description: "", flashback: false }),
  ]);
  const text = "赵横说：船是他们凿沉的。他摊开海图细看。五天前的清晨下着雨。";
  const check = (o: Partial<Parameters<typeof stateChecks>[1]> = {}, t = text) => stateChecks(t, { chapter: 5, plan: plan(), extraction: report(), changes: [], current: base, ...o }).map((i) => [i.level, i.code, i.dimension]);

  it("blocks a secret told by someone who cannot know it, unless the chapter shows how they learned it", () => {
    const extraction = report({ reveals: [{ characterId: "lin", secretId: "ship", quote: "船是他们凿沉的" }] });
    expect(check({ extraction })).toEqual([["block", "SECRET_LEAK", "character"]]);
    expect(check({ extraction, changes: [{ kind: "knowledge", id: "lin-ship", expectVersion: 0, body: { characterId: "lin", secretId: "ship", sinceChapter: 5 } }] })).toEqual([]);
    expect(check({ extraction: report({ reveals: [{ characterId: "lin", secretId: "ship", quote: "没有这句原文" }] }) })).toEqual([]);
  });
  it("notices an object used by someone who does not have it, and a name that lost a character", () => {
    expect(check({ extraction: report({ uses: [{ characterId: "lin", itemId: "chart", quote: "他摊开海图细看" }] }) })).toEqual([["should_fix", "ITEM_NOT_HELD", "character"]]);
    const t = text.replaceAll("赵横", "赵恒"), extraction = report({ ops: [{ op: "character.new", id: "zhaoheng", name: "赵恒", traits: [], notes: "", quote: "赵恒说" }] });
    expect(check({ extraction, plan: plan({ scenes: [{ place: "", characterIds: ["lin"], objective: "", obstacle: "", turn: "" }] }) }, t)).toEqual([["should_fix", "NAME_DRIFT", "character"], ["note", "NAME_MISSING", "character"]]);
  });
  it("lets anyone pick up an object nobody holds", () => {
    const current = new Map([...base, entity("item", "chart", { name: "海图", holderId: null })]);
    expect(check({ current, extraction: report({ uses: [{ characterId: "lin", itemId: "chart", quote: "他摊开海图细看" }] }) })).toEqual([]);
  });
  it("blocks a day before the story's latest unless it is a flashback", () => {
    const at = (day: number, flashback: boolean) => report({ ops: [{ op: "event.add", id: "e", day, description: "下雨", flashback, quote: "清晨下着雨" }] });
    expect(check({ extraction: at(1, false) })).toEqual([["block", "DAY_BACKWARDS", "timeline"]]);
    expect(check({ extraction: at(1, true) })).toEqual([]);
    expect(check({ extraction: at(5, false) })).toEqual([]);
  });
  it("reminds in the due chapter, blocks after it, and leaves a deferred hook alone", () => {
    const due = (h: Body<"hook">, after?: Body<"hook">) => check({ current: new Map([...base, entity("hook", "map", h)]), changes: after ? [{ kind: "hook", id: "map", expectVersion: 1, body: after }] : [] });
    expect(due(hook(5))).toEqual([["note", "HOOK_DUE", "hook"]]);
    expect(due(hook(4))).toEqual([["block", "HOOK_OVERDUE", "hook"]]);
    expect(due(hook(4, "deferred"))).toEqual([]);
    expect(due(hook(6))).toEqual([]);
    expect(due(hook(null))).toEqual([]);
    expect(due(hook(4), hook(4, "resolved"))).toEqual([["note", "HOOK_LATE", "hook"]]);
  });
  it("measures length within a fifth and finds English left in the prose", () => {
    const codes = (t: string) => textChecks(t, { targetChars: 100, rules: [] }).map((i) => i.code);
    expect([codes("字".repeat(79)), codes("字".repeat(80)), codes("字".repeat(120)), codes("字".repeat(121))]).toEqual([["TOO_SHORT"], [], [], ["TOO_LONG"]]);
    expect(codes(`${"字".repeat(90)}He opened the door slowly`)).toContain("ENGLISH_LEFT");
    expect(codes(`${"字".repeat(90)}OK，Mr. Li`)).toEqual([]);
  });
  it("applies edits by paragraph and leaves the rest untouched", () => {
    expect(applyEdits("一\n\n二\n\n三", { edits: [{ paragraph: 2, text: "" }, { paragraph: 3, text: "三改\n新段" }] })).toBe("一\n\n三改\n\n新段");
  });
});

describe("four reviewers", () => {
  const ok = (dimension: "character" | "hook" | "timeline" | "style", fact: string | null, verdict: "ok" | "problem") =>
    [dimension, { status: "checked", reason: null, discarded: 0, checks: [{ fact, verdict, severity: "note", note: `${dimension}说`, quote: "原文证据" }] }] satisfies Parameters<typeof mergeReviews>[0][number];
  it("turns opposite verdicts on one fact into a conflict with both sides", () => {
    const { issues } = mergeReviews([ok("character", "item/chart", "problem"), ok("timeline", "item/chart", "ok")]);
    expect(issues).toMatchObject([{ code: "REVIEW_CONFLICT", level: "should_fix", source: "model", fact: "item/chart" }]);
    expect(issues[0]!.message).toMatch(/character说[\s\S]*timeline说/);
    expect(mergeReviews([ok("character", "item/a", "problem"), ok("timeline", "item/b", "ok")]).issues[0]!.code).toBe("REVIEW");
    expect(mergeReviews([ok("character", null, "problem"), ok("timeline", null, "ok")]).issues[0]!.code).toBe("REVIEW");
  });

  it("runs them side by side, each with only its own facts", async () => {
    let now = 0, peak = 0;
    const prompts = new Map<string, string>();
    const e = make({ delayMs: 20, onSend: (r) => { if (r.purpose.startsWith("review.")) { prompts.set(r.purpose, r.prompt); peak = Math.max(peak, ++now); setTimeout(() => now--, 15); } } });
    const book = await founded(e);
    expect((await e.run(book, CHAPTER)).job.status).toBe("ready");
    expect(peak).toBe(4);
    expect(prompts.get("review.character")).toMatch(/secret\/sunk_ship/);
    expect(prompts.get("review.hook")).toMatch(/hook\/old_map/);
    for (const p of ["review.hook", "review.timeline", "review.style"]) expect(prompts.get(p)).not.toMatch(/secret\/sunk_ship/);
  });

  it("records a failed reviewer as unverified instead of passed, and still delivers the chapter", async () => {
    const e = make({ answer: (r) => {
      if (r.purpose === "review.timeline") throw new ModelError("TIMEOUT", "超时", { outcomeUnknown: true, charged: 3000 });
      return r.purpose === "review.hook" ? { text: "不是 JSON" } : scriptedAnswer(r);
    } }), book = await founded(e);
    const done = await e.run(book, CHAPTER);
    expect(done.job).toMatchObject({ status: "ready", outcomeUnknown: false });
    expect(done.reviews.map((r) => [r.dimension, r.status, r.reason?.split(":")[0] ?? null])).toEqual([["character", "checked", null], ["hook", "unverified", "BAD_OUTPUT"], ["timeline", "unverified", "TIMEOUT"], ["style", "checked", null]]);
    expect(done.calls.find((c) => c.step === "review.timeline")).toMatchObject({ status: "unknown", charged: 3000 });
  });

  it("stops the job on a rate limit and keeps what the other reviewers found", async () => {
    let limited = true;
    const e = make({ answer: (r) => { if (r.purpose === "review.hook" && limited) { limited = false; throw new ModelError("RATE_LIMITED", "usage limit"); } return scriptedAnswer(r); } }), book = await founded(e);
    const failed = await e.run(book, CHAPTER);
    expect(failed.job).toMatchObject({ status: "failed", error: { code: "RATE_LIMITED" } });
    e.sent.length = 0;
    expect((await e.resume(failed.job.id)).job.status).toBe("ready");
    expect(e.sent).toEqual(["review.hook"]);
  });

  it("waits for calls in flight when the budget holds only some of them at once", async () => {
    const probe = make(), b = await founded(probe), whole = await probe.run(b, CHAPTER);
    const reviews = whole.calls.filter((c) => c.step.startsWith("review.")), spent = whole.job.tokens - reviews.reduce((s, c) => s + c.charged, 0);
    const job = spent + reviews[0]!.estimate + reviews[1]!.estimate + 2500;
    let now = 0, peak = 0;
    const e = make({ delayMs: 20, onSend: (r) => { if (r.purpose.startsWith("review.")) { peak = Math.max(peak, ++now); setTimeout(() => now--, 15); } } }), book = await founded(e);
    e.limits({ job });
    const done = await e.run(book, CHAPTER);
    expect(done.job.status, done.job.error?.message).toBe("ready");
    expect(done.calls.every((c) => c.status === "ok")).toBe(true);
    expect(peak).toBeLessThan(4);
  });

  it("also waits when it is the day limit that holds only some of them", async () => {
    const probe = make(), whole = await probe.run(await founded(probe), CHAPTER), reviews = whole.calls.filter((c) => c.step.startsWith("review."));
    const e = make({ delayMs: 20 }), book = await founded(e);
    e.limits({ day: probe.ledger.used() - reviews.reduce((s, c) => s + c.charged, 0) + reviews[0]!.estimate + reviews[1]!.estimate + 2500 });
    const done = await e.run(book, CHAPTER);
    expect(done.job.status, done.job.error?.message).toBe("ready");
    expect(done.calls.filter((c) => c.status === "refused").every((c) => c.charged === 0)).toBe(true);
    expect(done.reviews.map((r) => r.status)).toEqual(["checked", "checked", "checked", "checked"]);
  });
});

describe("hard conflicts", () => {
  const leak = changed("extract", (x: Extraction, r) => { if (/第 1 章/.test(r.prompt)) x.reveals.push({ characterId: "linjin", secretId: "sunk_ship", quote: "林烬推开了渡口的门" }); });
  it("tries one repair, then needs the author's reason, which is kept", async () => {
    const e = make({ answer: leak }), book = await founded(e);
    const done = await e.run(book, CHAPTER), id = done.job.proposalId!;
    expect(done.steps.filter((s) => s.name === "revise")).toHaveLength(1);
    expect(done.issues.filter((i) => i.level === "block").map((i) => i.code)).toEqual(["SECRET_LEAK"]);
    const { contentHash } = e.store.proposalDetail(id);
    expect(() => e.store.confirm(id, contentHash)).toThrow(expect.objectContaining({ code: "CONFLICT", details: { issues: [expect.objectContaining({ code: "SECRET_LEAK" })] } }));
    expect(e.store.chapters(book)).toEqual([]);
    e.store.confirm(id, contentHash, { overrideReason: "他只是在试探" });
    expect(e.store.chapters(book)).toHaveLength(1);
    expect(JSON.stringify(e.store.proposalDetail(id))).toMatch(/他只是在试探/);
  });

  it("lets the author defer an overdue hook and then confirm without a reason", async () => {
    const e = make({ answer: changed("extract", (x: Extraction) => { x.ops = x.ops.filter((o) => !("id" in o && o.id === "old_map")); }) }), book = await founded(e, 3);
    const done = await e.run(book, CHAPTER), id = done.job.proposalId!;
    expect(done.issues.filter((i) => i.level === "block")).toMatchObject([{ code: "HOOK_OVERDUE", fact: "hook/old_map" }]);
    expect(done.steps.some((s) => s.name === "revise")).toBe(false);
    expect(() => e.accept(id)).toThrow(/硬冲突/);
    const h = e.store.entityMap(book).current.get("hook/old_map")!;
    e.accept(e.store.createProposal(book, { title: "延期", chapter: null, changes: [{ kind: "hook", id: "old_map", expectVersion: h.version, body: { ...(h.body as Body<"hook">), status: "deferred", note: "留到第二卷" } }] }, "author").id);
    const fresh = e.store.refresh(id);
    const d = e.store.proposalDetail(fresh.id);
    expect(d.evidence!.issues.filter((i) => i.level === "block")).toEqual([]);
    expect(d.evidence!.reviews).toHaveLength(4);
    e.store.confirm(fresh.id, d.contentHash, { acknowledgeStale: true });
    expect(e.store.chapters(book)).toHaveLength(4);
  });
});

it("keeps who a character is when a chapter updates how they are", async () => {
  const e = make({ answer: changed("extract", (x: Extraction, r) => { const n = Number(/第 (\d) 章/.exec(r.prompt)![1]); x.ops.push({ op: "character.update", id: "linjin", addTraits: [], now: `第${n}章后左手受伤`, quote: "林烬推开了渡口的门" }); }) });
  const book = await founded(e, 2), { notes } = e.store.entityMap(book).current.get("character/linjin")!.body as Body<"character">;
  expect(notes).toBe("想保住父亲留下的渡口，不肯求人。\n【近况】第2章后左手受伤");
});

describe("stages and language", () => {
  it("sends every stage to its own backend and effort, and records which", async () => {
    const e = make(), seen: string[] = [];
    const stages = { ...DEFAULT_SETTINGS.stages, draft: { backend: "agy", effort: "high" } } as const;
    e.store.saveSettings({ ...DEFAULT_SETTINGS, stages });
    const runner = new JobRunner({ jobs: e.jobs, reads: e.reads, skills, backend: (c) => ({ ...createScripted({ ledger: e.ledger, onSend: (r) => { seen.push(`${r.purpose} ${c.backend} ${c.effort}`); } }), name: c.backend }) });
    const book = e.store.createBook("书").id, f = runner.start(book, FOUNDATION).id;
    await runner.settled(f); e.accept(e.jobs.view(f).proposalId!);
    const { id } = runner.start(book, CHAPTER); await runner.settled(id);
    expect(seen).toEqual(["foundation.frame claude medium", "foundation.cast claude medium", "localize claude low", "plan claude medium", "draft agy high", "extract claude low",
      "review.character claude low", "review.hook claude low", "review.timeline claude low", "review.style claude low"]);
    expect(e.jobs.jobDetail(id).calls.find((c) => c.step === "draft")).toMatchObject({ backend: "agy", effort: "high" });
    expect(STAGES).toHaveLength(8);
  });

  it("refuses a level the backend does not have, and leaves the defaults on the plan", () => {
    const of = (backend: string, effort: string) => Settings.safeParse({ ...DEFAULT_SETTINGS, stages: { ...DEFAULT_SETTINGS.stages, review: { backend, effort } } }).success;
    expect([of("deepseek-flash", "max"), of("deepseek-flash", "medium"), of("claude", "max"), of("gemini-3.8-flash", "medium"), of("api", "low")]).toEqual([true, false, false, true, false]);
    expect(Object.values(DEFAULT_SETTINGS.stages).every((c) => c.backend === "claude")).toBe(true);
    expect([effortFor("deepseek-v4-pro", "medium"), effortFor("claude", "max"), effortFor("agy", "high")]).toEqual(["low", "low", "high"]);
  });

  it("en-zh: English instructions and settings with the Chinese name table; translated once, facts stay Chinese", async () => {
    const prompts: ModelRequest[] = [], e = make({ onSend: (r) => { prompts.push(r); } }), book = await founded(e, 1);
    const draft = prompts.find((r) => r.purpose === "draft")!;
    expect(draft.system).toMatch(/directly in Chinese/);
    expect(draft.prompt).toMatch(/林烬 — character \(linjin\)/);
    expect(draft.prompt).toMatch(/EN 想保住父亲留下的渡口/);
    expect(draft.prompt).toMatch(/林烬去账房找苏晚/);
    expect((e.store.entityMap(book).current.get("character/linjin")!.body as Body<"character">).notes).not.toMatch(/EN/);
    prompts.length = 0;
    await e.run(book, CHAPTER);
    const again = prompts.filter((r) => r.purpose === "localize");
    expect(again.length).toBe(1);
    expect(again[0]!.prompt).not.toMatch(/想保住父亲留下的渡口/);
  });

  it("zh: no translation, Chinese instructions; a running job keeps the language it started with", async () => {
    const prompts: ModelRequest[] = [], e = make({ onSend: (r) => { prompts.push(r); } });
    const book = await founded(e);
    prompts.length = 0;
    e.store.saveSettings({ ...DEFAULT_SETTINGS, language: "zh" });
    const { id } = e.runner.start(book, CHAPTER);
    e.store.saveSettings(DEFAULT_SETTINGS);
    await e.runner.settled(id);
    expect(e.jobs.view(id)).toMatchObject({ status: "ready", spec: { language: "zh" } });
    expect(prompts.some((r) => r.purpose === "localize")).toBe(false);
    expect(prompts.find((r) => r.purpose === "draft")!.system).toMatch(/用中文工作/);
  });

  it("asks again when a name was romanised, and falls back to the Chinese note rather than a wrong name", async () => {
    expect(lostNames("赵横推门", "赵恒 pushed the door", [{ name: "赵横", kind: "character", id: "z" }])).toEqual(["赵横"]);
    const prompts: ModelRequest[] = [];
    const e = make({ onSend: (r) => { prompts.push(r); }, answer: changed("localize", (v: { items: Array<{ en: string }> }) => { for (const i of v.items) i.en = i.en.replaceAll("林烬", "Lin Jin"); }) }), book = await founded(e);
    expect((await e.run(book, CHAPTER)).job.status).toBe("ready");
    expect(prompts.filter((r) => r.purpose === "localize")).toHaveLength(2);
    const draft = prompts.find((r) => r.purpose === "draft")!.prompt;
    expect(draft).not.toMatch(/Lin Jin/);
    expect(draft).toMatch(/「故事纲领」前提：渡口少年林烬/);
  });

  it("tells the reviser once how far off the length is, counted by the host", async () => {
    const prompts: string[] = [];
    const e = make({ answer: (r) => {
      if (r.purpose === "draft") return { text: scriptedAnswer({ ...r, prompt: r.prompt.replace(/目标 \d+ 字/, "目标 1600 字") }).text };
      if (r.purpose === "revise" && prompts.push(r.prompt) === 1) return { text: "", structured: { edits: [{ paragraph: 2, text: "" }] } };
      return scriptedAnswer(r);
    } }), book = await founded(e);
    const done = await e.run(book, CHAPTER);
    expect(prompts[1]).toMatch(/套用这些修改后全文是 \d+ 字，需要在 640–960 字之间/);
    expect(countChars(done.draft!.text)).toBeLessThanOrEqual(960);
  });
});

it("upgrades an R2 database in place and keeps the limits the author set", () => {
  const path = join(dir, "v3.db"), old = new DatabaseSync(path);
  old.exec(`${SCHEMA}; ${SCHEMA_V3}; PRAGMA user_version = 3;`);
  const limits = { call: 90_000, job: 200_000, day: 500_000 };
  old.prepare("INSERT INTO settings (id,value) VALUES (1,?)").run(JSON.stringify({ backend: "agy", effort: "high", limits, contextTokens: 9000 }));
  old.close();
  const db = openWriter(path), s = new Store(db);
  expect(s.settings()).toEqual({ ...DEFAULT_SETTINGS, limits, contextTokens: 9000 });
  expect(s.saveSettings({ ...s.settings(), language: "zh" }).language).toBe("zh");
  db.close();
});

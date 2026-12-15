import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContextWindowExceededError, LLMRequestTimeoutError, type LLMMessage, type LLMResponse } from "../llm/provider.js";
import { LLMConfigurationError } from "../utils/effective-llm-config.js";
import {
  createInkOSArcModel, parseChapterMarkdown, redactSecretLikeText, resolveArcModelForProject, toArcModelError, type ArcTextCompleter,
} from "../arc/llm-adapter.js";
import { initTruth } from "../arc/truth.js";
import { runAudit } from "../arc/audit.js";
import { runChapterJob, loadChapterJob } from "../arc/chapter-job.js";
import { loadChapterTrace } from "../arc/trace.js";
import { arcPaths } from "../arc/paths.js";
import { sampleTruth } from "../arc/eval/cases.js";
import type { ArcModelContext } from "../arc/model.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true }))); });

const usage = (p: number, c: number): LLMResponse["usage"] => ({ promptTokens: p, completionTokens: c, totalTokens: p + c });

/** Mock upstream completer: routes by prompt kind and plays back queued replies. */
function mockCompleter(replies: { outline?: string[]; chapter?: string[]; extract?: string[] }) {
  const queues = { outline: [...(replies.outline ?? [])], chapter: [...(replies.chapter ?? [])], extract: [...(replies.extract ?? [])] };
  const calls: Array<{ kind: keyof typeof queues; temperature?: number }> = [];
  const complete: ArcTextCompleter = async (messages: ReadonlyArray<LLMMessage>, options) => {
    const kind: keyof typeof queues = messages[0]!.content.startsWith("你从小说章节中抽取") ? "extract"
      : messages.at(-1)!.content.includes("大纲，只输出") ? "outline" : "chapter";
    calls.push({ kind, temperature: options?.temperature });
    const next = queues[kind].shift();
    if (next === undefined) throw new Error(`no scripted ${kind} reply`);
    return { content: next, usage: kind === "extract" ? usage(300, 100) : usage(1000, 500) };
  };
  return { complete, calls };
}

function ctx(chapter = 3): ArcModelContext {
  return { chapter, truth: sampleTruth(), style: { bannedWords: [], notes: [] }, citations: [] };
}

const goodExtraction = JSON.stringify({
  ops: [{ op: "character.gain", characterId: "linjin", item: "铜钥匙" }, { op: "timeline.add", event: { id: "night", day: 5, description: "夜探", flashback: false } }],
  claims: { reveals: [], itemUses: [{ characterId: "linjin", item: "短剑" }] },
  citedSettingIds: ["sect_rules"],
});

describe("InkOS Arc model adapter", () => {
  it("drafts in two steps (text, then structured extraction) and sums token usage", async () => {
    const { complete, calls } = mockCompleter({ chapter: ["# 夜色\n林烬想起门规，止步于藏经阁外。"], extract: ["```json\n" + goodExtraction + "\n```"] });
    const model = createInkOSArcModel({ complete, writingTemperature: 0.7 });
    const r = await model.draft(ctx(), "要点");
    expect(r.value).toMatchObject({ chapter: 3, title: "夜色", text: "林烬想起门规，止步于藏经阁外。" });
    expect(r.value.ops).toHaveLength(2);
    expect(r.value.claims.itemUses).toEqual([{ characterId: "linjin", item: "短剑" }]);
    expect(r.value.citations).toEqual([expect.objectContaining({ settingId: "sect_rules", version: 1 })]);
    expect(r.value.extractionError).toBeUndefined();
    expect(r.usage).toEqual({ input: 1300, output: 600 });
    expect(calls).toEqual([{ kind: "chapter", temperature: 0.7 }, { kind: "extract", temperature: 0 }]);
  });

  it("repairs an invalid extraction once, counting both extraction calls", async () => {
    const { complete } = mockCompleter({ chapter: ["# 夜色\n正文"], extract: ['{"ops":[{"op":"character.fly","characterId":"linjin"}]}', goodExtraction] });
    const r = await createInkOSArcModel({ complete }).draft(ctx(), "要点");
    expect(r.value.extractionError).toBeUndefined();
    expect(r.value.ops).toHaveLength(2);
    expect(r.usage).toEqual({ input: 1600, output: 700 });
  });

  it("after two invalid extractions returns empty facts + extractionError, which the audit blocks", async () => {
    const { complete } = mockCompleter({ chapter: ["# 夜色\n正文"], extract: ["not json", '{"ops":[],"claims":{"reveals":[{"characterId":"ghost","secretId":"royal_orphan"}]}}'] });
    const r = await createInkOSArcModel({ complete }).draft(ctx(), "要点");
    expect(r.value.ops).toEqual([]);
    expect(r.value.extractionError).toMatch(/unknown ids: character ghost/);
    const report = await runAudit(r.value, sampleTruth(), { bannedWords: [], notes: [] });
    expect(report.verdict).toBe("needs_author");
    expect(report.issues[0]).toMatchObject({ code: "extraction_failed", severity: "blocker" });
  });

  it("maps upstream errors to Arc codes and redacts secret-like text", () => {
    expect(toArcModelError(Object.assign(new Error("API 返回 429 (请求过多)"), { status: 429 })).code).toBe("ARC_MODEL_RATE_LIMITED");
    expect(toArcModelError(new LLMRequestTimeoutError(1000)).code).toBe("ARC_MODEL_TIMEOUT");
    expect(toArcModelError(new ContextWindowExceededError({ estimatedInputTokens: 9, reservedOutputTokens: 9, contextWindow: 10, model: "m" })).code).toBe("ARC_CONTEXT_EXCEEDED");
    expect(toArcModelError(new LLMConfigurationError("MISSING_API_KEY", "no key")).code).toBe("ARC_MODEL_UNAVAILABLE");
    const e = toArcModelError(new Error("upstream said Authorization: Bearer sk-test-secret-12345 api_key=abc123"));
    expect(e.code).toBe("ARC_MODEL_FAILED");
    expect(e.message).not.toContain("sk-test-secret-12345");
    expect(e.message).not.toContain("abc123");
    expect(redactSecretLikeText("key sk-abcdefghij end")).toBe("key [REDACTED] end");
  });

  it("parses chapter markdown titles", () => {
    expect(parseChapterMarkdown("# 第3章 夜色\n\n正文", 3)).toEqual({ title: "夜色", body: "正文" });
    expect(parseChapterMarkdown("没有标题的正文", 4)).toEqual({ title: "第4章", body: "没有标题的正文" });
  });

  it("returns undefined (→ 503 upstream) when no model is configured", async () => {
    const missing = async () => { throw new LLMConfigurationError("MISSING_API_KEY", "missing"); };
    expect(await resolveArcModelForProject("/nowhere", { loadConfig: missing as never })).toBeUndefined();
    const noModel = async () => ({ llm: { model: "" } });
    expect(await resolveArcModelForProject("/nowhere", { loadConfig: noModel as never })).toBeUndefined();
    const dir = await mkdtemp(join(tmpdir(), "arc-noconfig-"));
    roots.push(dir);
    expect(await resolveArcModelForProject(dir)).toBeUndefined();
  });
});

describe("chapter job on the adapter (mock upstream)", () => {
  async function book() {
    const dir = await mkdtemp(join(tmpdir(), "arc-llm-job-"));
    roots.push(dir);
    await initTruth(dir, sampleTruth());
    return dir;
  }

  it("catches a leak reported by extraction, revises, and records real usage in the trace", async () => {
    const bookDir = await book();
    const leak = JSON.stringify({ ops: [], claims: { reveals: [{ characterId: "linjin", secretId: "royal_orphan", quote: "身世" }] }, citedSettingIds: [] });
    const { complete } = mockCompleter({
      outline: ["- 夜探"],
      chapter: ["# 夜色\n林烬隐约提起自己的身世。", "# 夜色\n林烬在后山练剑。"],
      extract: [leak, goodExtraction],
    });
    const r = await runChapterJob({ bookDir, model: createInkOSArcModel({ complete }), style: { bannedWords: [], notes: [] } }, 3);
    expect(r.job).toMatchObject({ status: "awaiting_author", revisions: 1 });
    expect(r.proposal?.audit?.verdict).toBe("pass");
    const trace = await loadChapterTrace(bookDir, 3);
    // outline 1000/500 + draft (1000/500 + 300/100) + revise (1000/500 + 300/100)
    expect(trace?.tokens).toEqual({ input: 3600, output: 1700, total: 5300 });
    expect(trace?.auditCount).toBe(2);
  });

  it("halts on budget using reported usage", async () => {
    const bookDir = await book();
    const { complete } = mockCompleter({ outline: ["- 夜探"], chapter: ["# 夜色\n正文"], extract: [goodExtraction] });
    const r = await runChapterJob({ bookDir, model: createInkOSArcModel({ complete }), style: { bannedWords: [], notes: [] }, budget: { maxTokens: 2000 } }, 3);
    expect(r.job).toMatchObject({ status: "halted", stage: "draft", lastError: { code: "ARC_BUDGET_EXCEEDED" } });
    expect((await loadChapterTrace(bookDir, 3))?.tokens.total).toBe(3400);
  });

  it("keeps the stage resumable on rate limits and never persists secret text", async () => {
    const bookDir = await book();
    const complete: ArcTextCompleter = async () => { throw Object.assign(new Error("429 rate limited for Bearer sk-test-secret-12345"), { status: 429 }); };
    await expect(runChapterJob({ bookDir, model: createInkOSArcModel({ complete }), style: { bannedWords: [], notes: [] } }, 3)).rejects.toMatchObject({ code: "ARC_MODEL_RATE_LIMITED" });
    const job = await loadChapterJob(bookDir, 3);
    expect(job).toMatchObject({ stage: "outline", status: "running", lastError: { code: "ARC_MODEL_RATE_LIMITED" } });
    const onDisk = await readFile(arcPaths.job(bookDir, 3), "utf-8") + await readFile(arcPaths.trace(bookDir, 3), "utf-8");
    expect(onDisk).not.toContain("sk-test-secret-12345");
  });
});

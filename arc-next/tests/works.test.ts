import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEngine, type Engine } from "../src/engine/app.ts";
import { workChecks, type ModelWork } from "../src/engine/works/extract.ts";
import { copiedRun, measureWork, sampleWork } from "../src/engine/works/sample.ts";
import type { Method, Output } from "../src/shared/ipc.ts";

const SKILLS = join(import.meta.dirname, "..", "assets", "inkos-skills");
let dir = "", engine: Engine | undefined;
afterEach(() => { engine?.shutdown(); engine = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });
const start = () => {
  dir = mkdtempSync(join(tmpdir(), "arc-works-"));
  engine = createEngine({ dataDir: dir, skillsDir: SKILLS, scriptedDelayMs: 0, emit: () => {}, key: async () => null });
  engine.setKeys({ deepseek: true, gemini: false });
  return engine;
};
async function ok<M extends Method>(e: Engine, method: M, input: unknown): Promise<Output<M>> {
  const r = await e.dispatch(method, input);
  if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
  return r.value as Output<M>;
}

const chapter = (n: number) => `第${n}章 潮起\n\n林烬推开渡口的门。雾很重。\n\n“船呢？”苏晚问。\n\n“沉了。”他说，手指在海图上停了一下，又移开。潮水退得比往年早，商会的人已经在码头上贴了告示，说渡契过了潮期就作废。\n`;
const WORK = Array.from({ length: 12 }, (_, i) => chapter(i + 1)).join("\n");

describe("measuring a work", () => {
  it("counts chapters, sentence length and dialogue", () => {
    const s = measureWork(WORK);
    expect(s.chapters).toBe(12);
    expect(s.avgChapterChars).toBeGreaterThan(50);
    expect(s.dialogueShare).toBeGreaterThan(0);
    expect(s.dialogueShare).toBeLessThan(0.2);
    expect(s.shortSentenceShare).toBeGreaterThan(0.3);
  });

  it("keeps the beginning, middle and end of a long work within the budget", () => {
    const long = Array.from({ length: 400 }, (_, i) => chapter(i + 1)).join("\n");
    const { sample, parts } = sampleWork(long, 6000);
    expect(parts).toHaveLength(3);
    expect(sample.length).toBeLessThan(6200);
    expect(sample.startsWith("第1章")).toBe(true);
    expect(sample).toContain("第400章");
    expect(sampleWork(WORK, 60_000).parts).toEqual([WORK.trim()]);
  });
});

describe("card rules", () => {
  const good: ModelWork = {
    style: "短句为主，对话少而硬，情绪落在动作上。", structure: "开篇即入局，每章两三个场景。", world: "潮期决定买卖，商会掌握渡契。",
    evidence: [{ card: "style", quote: "雾很重", point: "短句" }, { card: "structure", quote: "林烬推开渡口的门", point: "直接入场" }, { card: "world", quote: "渡契过了潮期就作废", point: "规则" }],
    gaps: [],
  };
  it("passes cards that describe the writing", () => {
    expect(workChecks(good, WORK)).toEqual([]);
  });
  it("flags cards that copy the text and quotes that are not in it", () => {
    const bad = { ...good, style: "照这样写：潮水退得比往年早，商会的人已经在码头上贴了告示。", evidence: [{ card: "style" as const, quote: "这句不在原文", point: "x" }] };
    expect(workChecks(bad, WORK).map((c) => [c.code, c.card])).toEqual([["COPIED_TEXT", "style"], ["NO_EVIDENCE", "structure"], ["NO_EVIDENCE", "world"], ["QUOTE_NOT_FOUND", "style"]]);
    expect(copiedRun("完全不同的一句话，和原文没有关系，长度也足够", WORK)).toBeNull();
  });
});

describe("extracting and applying", () => {
  it("stores a profile with its spend and turns it into a proposal the author confirms", async () => {
    const e = start();
    const profile = await ok(e, "works.extract", { title: "潮信", text: WORK });
    expect(profile.stats.chapters).toBe(12);
    expect(profile.tokens).toBeGreaterThan(0);
    expect(profile.checks).toEqual([]);
    expect(profile.cards.world).toContain("渡契");
    expect(await ok(e, "works.list", {})).toHaveLength(1);

    const book = await ok(e, "books.create", { title: "新书" });
    const proposal = await ok(e, "works.apply", { id: profile.id, bookId: book.id, cards: { ...profile.cards, structure: "" } });
    expect(proposal.changes).toBe(2);
    const detail = await ok(e, "proposals.get", { proposalId: proposal.id });
    expect(detail.content.changes.map((c) => c.id)).toEqual(["card-world", "card-style"]);
    await ok(e, "proposals.confirm", { proposalId: proposal.id, contentHash: detail.contentHash });
    expect((await ok(e, "works.get", { id: profile.id })).applied).toEqual([expect.objectContaining({ bookId: book.id, proposalId: proposal.id })]);
    expect(await e.dispatch("works.apply", { id: profile.id, bookId: book.id, cards: { style: profile.cards.style, structure: "", world: profile.cards.world } })).toMatchObject({ ok: false, error: { code: "INVALID" } });
  });

  it("refuses text too short to say anything about the writing", async () => {
    const e = start();
    expect(await e.dispatch("works.extract", { title: "短", text: "太短了" })).toMatchObject({ ok: false, error: { code: "INVALID" } });
  });
});

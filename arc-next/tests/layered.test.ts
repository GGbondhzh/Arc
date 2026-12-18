import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type JobSpec } from "../src/shared/domain.ts";
import { openWriter } from "../src/engine/db/open.ts";
import { SCHEMA, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6 } from "../src/engine/db/schema.ts";
import { nextChapter } from "../src/engine/context/volumes.ts";
import type { ModelRequest } from "../src/engine/models/types.ts";
import { outlineProblems } from "../src/engine/steps/volume.ts";
import { CHAPTER, engine } from "./support/jobs.ts";

let dir: string, n = 0;
const open: Array<{ close(): void }> = [];
const make = (onSend?: (r: ModelRequest) => void) => { const e = engine(join(dir, `${n++}`, "arc.db"), onSend ? { onSend } : {}); open.push(e); return e; };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "arc-next-layered-")); });
afterEach(() => { for (const e of open.splice(0)) e.close(); rmSync(dir, { recursive: true, force: true }); });

const CARDS = { positioning: "男频悬疑，卖点是每卷一次反杀", tropes: "扮猪吃虎", structure: "三幕一卷，卷末大反转", world: "潮期决定买卖，商会握着渡契", style: "短句，冷峻，少形容词" };
const FOUNDATION: JobSpec = { kind: "foundation", premise: "渡口少年与沉船", chapters: 10, cards: CARDS };

describe("starting from an existing work", () => {
  it("reads the source with the matching method and leaves original books unchanged", async () => {
    const prompts: ModelRequest[] = [];
    const e = make((r) => prompts.push(r)), book = e.store.createBook("同人").id;
    const source = `${"第1章 沉船\n\n苏晚把海图压在灯下，渡口的钟响了三声。".repeat(20)}`;
    const done = await e.run(book, { kind: "foundation", premise: "平行世界：苏晚那夜没有上船", chapters: 10, origin: { mode: "fanfic", title: "潮信", source } });
    expect(done.job.status).toBe("ready");
    const frame = prompts.find((r) => r.purpose === "foundation.frame")!;
    expect(frame.prompt).toContain("【同人的原作：《潮信》】");
    expect(frame.prompt).toContain("苏晚把海图压在灯下");
    expect(frame.prompt).toContain("接下来要写约 10 章");
    expect(frame.system).toContain("# 同人");
    expect(frame.system).not.toContain("# 番外");
    prompts.length = 0;
    await e.run(e.store.createBook("原创").id, FOUNDATION);
    expect(prompts.find((r) => r.purpose === "foundation.frame")!.system).not.toMatch(/# 同人|Arc 的方法说明/);
  });
});

describe("outline, then volume outline, then chapter", () => {
  it("keeps market cards in the outline layers and gives chapters only the style card", async () => {
    const prompts: ModelRequest[] = [];
    const e = make((r) => prompts.push(r)), book = e.store.createBook("渡口").id;
    const foundation = await e.run(book, FOUNDATION);
    expect(prompts.find((r) => r.purpose === "foundation.frame")!.prompt).toContain("每卷一次反杀");
    e.accept(foundation.job.proposalId!);
    const current = e.store.entityMap(book).current;
    expect(["card-positioning", "card-tropes", "card-structure", "card-world", "card-style"].every((id) => current.has(`setting/${id}`))).toBe(true);

    expect(nextChapter(e.reads, book)).toMatchObject({ chapter: 1, volume: { number: 1, fromChapter: 1, toChapter: 5 }, outline: null, outlined: 0, remaining: 5 });
    expect(() => e.runner.start(book, { kind: "volume", volume: 9, instruction: "" })).toThrow(/没有第 9 卷/);

    const volume = await e.run(book, { kind: "volume", volume: 1, instruction: "前两章就要有一次反杀" });
    expect(volume.job).toMatchObject({ status: "ready", kind: "volume", chapter: null, proposalStatus: "awaiting_author" });
    expect(volume.steps.map((s) => s.name)).toEqual(["outline", "propose"]);
    const outlinePrompt = prompts.find((r) => r.purpose === "outline")!.prompt;
    expect(outlinePrompt).toContain("每卷一次反杀");
    expect(outlinePrompt).toContain("前两章就要有一次反杀");
    expect(outlinePrompt).toContain("商会握着渡契");
    expect(outlinePrompt).not.toContain("少形容词");
    const { content } = e.store.proposalDetail(volume.job.proposalId!);
    expect(content.changes.map((c) => c.id)).toEqual([1, 2, 3, 4, 5].map((c) => `chapter-${c}`));
    expect(nextChapter(e.reads, book).outline).toBeNull();
    e.accept(volume.job.proposalId!);
    expect(nextChapter(e.reads, book)).toMatchObject({ outline: { chapter: 1, volume: 1, goal: "林烬在第 1 章离沉船更近一步" }, outlined: 5 });

    prompts.length = 0;
    const chapter = await e.run(book, CHAPTER);
    expect(chapter.job).toMatchObject({ status: "ready", chapter: 1 });
    const plan = prompts.find((r) => r.purpose === "plan")!.prompt, draft = prompts.find((r) => r.purpose === "draft")!.prompt;
    for (const text of [plan, draft]) {
      expect(text).toContain("林烬在第 1 章离沉船更近一步");
      expect(text).toContain("林烬在第 2 章离沉船更近一步");
      expect(text).not.toContain("林烬在第 3 章离沉船更近一步");
      expect(text).toContain("少形容词");
      expect(text).not.toContain("每卷一次反杀");
      expect(text).not.toContain("扮猪吃虎");
      expect(text).not.toContain("商会握着渡契");
    }
    expect(draft).toContain("[Style card] in the material");
  });

  it("outlines only the chapters still to write and refuses finished volumes", async () => {
    const e = make(), book = e.store.createBook("渡口").id;
    e.accept((await e.run(book, FOUNDATION)).job.proposalId!);
    for (let i = 0; i < 5; i++) e.accept((await e.run(book, CHAPTER)).job.proposalId!);
    expect(() => e.runner.start(book, { kind: "volume", volume: 1, instruction: "" })).toThrow(/已经写完/);
    expect(nextChapter(e.reads, book)).toMatchObject({ chapter: 6, volume: { number: 2 }, outline: null });
    const v2 = await e.run(book, { kind: "volume", volume: 2, instruction: "" });
    expect(v2.steps.map((s) => s.name)).toEqual(["recap", "outline", "propose"]);
    const { content } = e.store.proposalDetail(v2.job.proposalId!);
    expect(content.title).toBe("第 2 卷章纲（第 6–10 章），附第 1 卷回顾");
    expect(content.changes[0]).toMatchObject({ kind: "summary", id: "volume-1", body: { chapter: 5, events: expect.stringContaining("林烬") } });
    e.accept(v2.job.proposalId!);
    expect(e.store.entityMap(book).current.has("summary/volume-1")).toBe(true);
  });

  it("writes the next volume's chapters with the recap in place of the finished volume's chapter summaries", async () => {
    const prompts: ModelRequest[] = [];
    const e = make((r) => prompts.push(r)), book = e.store.createBook("渡口").id;
    e.accept((await e.run(book, FOUNDATION)).job.proposalId!);
    for (let i = 0; i < 5; i++) e.accept((await e.run(book, CHAPTER)).job.proposalId!);
    e.accept((await e.run(book, { kind: "volume", volume: 2, instruction: "" })).job.proposalId!);
    expect(prompts.find((r) => r.purpose === "outline")!.prompt).toMatch(/第 1 卷回顾：第 1 卷：/);
    e.accept((await e.run(book, CHAPTER)).job.proposalId!);
    prompts.length = 0;
    const seventh = await e.run(book, CHAPTER);
    const plan = prompts.find((r) => r.purpose === "plan")!.prompt;
    expect(plan).toMatch(/## Earlier volumes in brief\n- Volume 1 \(chapters 1-5\): EN 第 1 卷：/);
    expect(plan).toMatch(/- Chapter 6: /);
    expect(seventh.context?.included).toContainEqual({ label: "第 1 卷回顾", protected: true });
    expect(seventh.context?.archived).toBeGreaterThan(0);
  });

  it("checks that the outline covers the requested chapters with known hooks", () => {
    const chapter = (c: number, hooks: Array<{ id: string; action: "advance" | "resolve"; how: string }> = []) => ({ chapter: c, title: "", goal: "g", events: ["e"], hooks, endState: "s" });
    expect(outlineProblems({ chapters: [chapter(3), chapter(4)] }, 3, 4, new Set())).toEqual([]);
    expect(outlineProblems({ chapters: [chapter(3)] }, 3, 4, new Set())).toHaveLength(1);
    expect(outlineProblems({ chapters: [chapter(3, [{ id: "ghost", action: "advance", how: "x" }]), chapter(4)] }, 3, 4, new Set(["bell"]))[0]).toMatch(/ghost/);
  });
});

describe("upgrading an existing database", () => {
  it("lets old job rows survive and accepts volume jobs afterwards", () => {
    const path = join(dir, "old.db"), old = new DatabaseSync(path, { enableForeignKeyConstraints: true });
    old.exec(`${SCHEMA}; ${SCHEMA_V3}; ${SCHEMA_V4}; ${SCHEMA_V5}; ${SCHEMA_V6}; PRAGMA user_version = 6;`);
    old.exec("INSERT INTO books (id,title) VALUES ('b','书')");
    old.exec(`INSERT INTO jobs (id,book_id,kind,chapter,spec,status) VALUES ('j1','b','foundation',NULL,'{}','cancelled')`);
    old.exec(`INSERT INTO job_steps (job_id,name,round,input_hash,status) VALUES ('j1','foundation.frame',0,'h','failed')`);
    old.exec(`INSERT INTO settings (id,value) VALUES (1,'${JSON.stringify({ ...DEFAULT_SETTINGS, stages: Object.fromEntries(Object.entries(DEFAULT_SETTINGS.stages).filter(([k]) => k !== "outline")) })}')`);
    old.close();
    const db = openWriter(path);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: 9 });
    expect(db.prepare("SELECT count(*) n FROM job_steps WHERE job_id='j1'").get()).toEqual({ n: 1 });
    db.exec(`INSERT INTO jobs (id,book_id,kind,chapter,spec,status) VALUES ('j2','b','volume',NULL,'{}','cancelled')`);
    expect(() => db.exec("DELETE FROM jobs WHERE id='j2'")).toThrow(/ARC_APPEND_ONLY/);
    expect(() => db.exec(`INSERT INTO jobs (id,book_id,kind,chapter,spec,status) VALUES ('j3','b','volume',NULL,'{}','failed'), ('j4','b','volume',NULL,'{}','failed')`)).toThrow(/UNIQUE/);
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    db.close();
    const e = engine(path); open.push(e);
    expect(e.reads.settings().stages.outline).toEqual(DEFAULT_SETTINGS.stages.outline);
  });
});

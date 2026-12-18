import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Change } from "../src/shared/domain.ts";
import { assembleContext } from "../src/engine/context/assemble.ts";
import { bigrams, fullText, fuse, passages } from "../src/engine/context/search.ts";
import { openWriter } from "../src/engine/db/open.ts";
import { SCHEMA } from "../src/engine/db/schema.ts";
import { createAgyCli, estimateAgyCall } from "../src/engine/models/agy-cli.ts";
import { Ledger } from "../src/engine/models/ledger.ts";
import type { RunRequest, RunResult } from "../src/engine/models/process.ts";
import { SKILLS_DIR } from "../src/engine/skills/manifest.ts";
import { loadSkillPacks } from "../src/engine/skills/packs.ts";
import { Store } from "../src/engine/store.ts";
import { chapter, character, commit, content, item, secret } from "./support/world.ts";

let dir: string, db: DatabaseSync, store: Store, book: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "arc-next-context-")); db = openWriter(join(dir, "arc.db")); store = new Store(db); book = store.createBook("烬火宗").id; });
afterEach(() => { if (db.isOpen) db.close(); rmSync(dir, { recursive: true, force: true }); });
const setting = (id: string, body: string, keywords: string[] = []): Change => ({ kind: "setting", id, expectVersion: 0, body: { title: id, body, keywords } });
const hook = (id: string, status: "open" | "resolved", due: number | null): Change => ({ kind: "hook", id, expectVersion: 0, body: { description: `${id}的悬念`, status, plantedChapter: 1, dueByChapter: due, note: "" } });
const pack = (query: string, extra: object = {}) => assembleContext(store, { bookId: book, chapter: 2, budget: 4000, query, ...extra });

describe("search", () => {
  it("finds two-character names", () => {
    expect(bigrams("林烬握剑 HP3")).toEqual(["林烬", "烬握", "握剑", "hp3"]);
    expect(fullText(["苏晚在账房算账", "林烬推开了门", "山路很长"], "林烬")).toEqual([1]);
    expect(fullText(["a"], "！？")).toEqual([]);
    expect(fullText(['引号 " OR 星号 *'], '" OR * NEAR(')).toEqual([0]);
  });
  it("prefers what several lists agree on, and splits without losing text", () => {
    expect(fuse([[1, 2], [2, 3]])[0]).toBe(2);
    const text = Array.from({ length: 30 }, (_, i) => `第${i}段`.repeat(20)).join("\n") + `\n${"长".repeat(2000)}`;
    expect(passages(text).join("").replace(/\n/g, "")).toBe(text.replace(/\n/g, ""));
  });
});

describe("context", () => {
  const world = (more: Change[] = []) => commit(store, book, content([
    setting("brief", "少年与火"), setting("rules", "不得御空飞行"),
    { ...setting("volume-1", "第一卷任务", ["第1-5章"]) }, { ...setting("volume-2", "第二卷任务", ["第6-9章"]) },
    character("linjin", "林烬"), character("suwan", "苏晚"), item("sword", "linjin"), secret("orphan"),
    { kind: "knowledge", id: "suwan-orphan", expectVersion: 0, body: { characterId: "suwan", secretId: "orphan", sinceChapter: 0 } },
    hook("letter", "open", 1), hook("done", "resolved", 1), ...more,
  ], chapter(1, "林烬藏好了短剑。\n\n夜里下起了雨。")));

  it("always carries rules, the current volume, who knows what, open hooks and the last chapter's end", () => {
    world();
    const p = pack("");
    expect(p.text).toMatch(/不得御空飞行/);
    expect(p.text).toMatch(/第一卷任务/);
    expect(p.text).not.toMatch(/第二卷任务|done的悬念/);
    expect(p.text).toMatch(/orphan：.*知情：苏晚；其余角色不知道/);
    expect(p.text).toMatch(/letter：.*已逾期/);
    expect(p.text).toMatch(/夜里下起了雨/);
    expect(p.citations).toContainEqual(expect.objectContaining({ source: "chapter", id: "1", version: 1 }));
    expect(p.citations.every((c) => c.version > 0 && c.hash.length === 64)).toBe(true);
  });

  it("drops only optional material when space is short, says what it dropped, and refuses to cut protected material", () => {
    world(Array.from({ length: 30 }, (_, i) => setting(`town${i}`, `第${i}座城的来历，${"旧".repeat(60)}`, [`城${i}号`])));
    const roomy = pack("", { budget: 9000 }), tight = pack("林烬去城7号", { budget: 1200 });
    expect(roomy.omitted).toEqual([]);
    expect(tight.tokens).toBeLessThanOrEqual(1200);
    expect(tight.omitted.length).toBeGreaterThan(10);
    expect(tight.text).toMatch(/第7座城/);
    expect(tight.text).toMatch(/不得御空飞行/);
    expect(() => pack("", { budget: 100 })).toThrow(/超过上下文上限 100/);
  });

  it("leaves out far-off hooks this chapter does not touch before giving up, and lists them", () => {
    world([hook("near", "open", 3), hook("far", "open", 40), hook("wanted", "open", 50), hook("never", "open", null)]);
    const all = pack("wanted", { budget: 4000 }), p = pack("wanted", { budget: all.tokens - 80 });
    expect(all.omitted).toEqual([]);
    expect(p.omitted).toEqual(expect.arrayContaining(["秘密 orphan", "伏笔 never"]));
    for (const kept of ["near", "wanted", "letter"]) expect(p.text).toMatch(new RegExp(`${kept}的悬念`));
    expect(p.tokens).toBeLessThanOrEqual(all.tokens - 80);
  });

  it("finds old passages and references, and names what nothing covers", () => {
    world();
    store.saveReference({ bookId: null, title: "兵器谱", text: "玄铁短剑遇水则鸣。" });
    const other = store.createBook("别的书").id;
    store.saveReference({ bookId: other, title: "秘本", text: "玄铁短剑是假的。" });
    for (const n of [2, 3]) commit(store, book, content([], chapter(n, `第${n}章无关的内容。`)));
    const p = assembleContext(store, { bookId: book, chapter: 4, budget: 4000, query: "林烬取出玄铁短剑", needs: ["玄铁短剑", "天机阁"] });
    expect(p.text).toMatch(/遇水则鸣/);
    expect(p.text).toMatch(/（第 1 章）林烬藏好了短剑/);
    expect(p.text).not.toMatch(/是假的/);
    expect(p.gaps).toEqual(["天机阁"]);
  });
});

describe("folding finished volumes", () => {
  const summary = (n: number, events: string): Change => ({ kind: "summary", id: `ch-${n}`, expectVersion: 0, body: { chapter: n, events, changes: "" } });
  const event = (n: number, i: number, text: string): Change => ({ kind: "event", id: `e${n}-${i}`, expectVersion: 0, body: { day: n, chapter: n, description: text, flashback: false } });
  const fact = (n: number, i: number, text: string): Change => ({ kind: "fact", id: `f${n}-${i}`, expectVersion: 0, body: { subject: "linjin", predicate: `第${n}章事实${i}`, object: text, fromChapter: n, untilChapter: null } });
  const recap = (v: number, to: number, events: string): Change => ({ kind: "summary", id: `volume-${v}`, expectVersion: 0, body: { chapter: to, events, changes: "海图在苏晚手里" } });
  const book30 = (recaps: Change[], volumeSize = 10, written = 20, chapters = 30) => {
    const vols = Array.from({ length: chapters / volumeSize }, (_, v) => setting(`volume-${v + 1}`, `第${v + 1}卷任务`, [`第${v * volumeSize + 1}-${(v + 1) * volumeSize}章`]));
    commit(store, book, content([setting("brief", "少年与火"), setting("rules", "不得御空飞行"), character("linjin", "林烬"), character("suwan", "苏晚"), ...vols]));
    for (let n = 1; n <= written; n++) commit(store, book, content([
      character(`npc${n}`, `过客${n}号`),
      summary(n, `第${n}章，林烬在渡口遇见过客${n}号，${"潮水涨落".repeat(25)}`),
      ...[1, 2, 3].map((i) => event(n, i, `第${n}章第${i}件事，${"雨".repeat(40)}`)),
      ...[1, 2, 3].map((i) => fact(n, i, `第${n}章确立的第${i}条，${"盐".repeat(40)}`)),
    ], chapter(n, `第${n}章正文。林烬推开门。${"风".repeat(300)}`)));
    if (recaps.length) commit(store, book, content(recaps));
  };

  it("swaps a finished volume's chapter summaries and events for its recap, and keeps them findable", () => {
    book30([recap(1, 10, "林烬在渡口查清沉船来历"), recap(2, 20, "林烬与苏晚结盟，过客5号背叛")]);
    const p = assembleContext(store, { bookId: book, chapter: 21, budget: 20000, query: "" });
    expect(p.text).toMatch(/## 往卷回顾\n- 第 1 卷（第 1–10 章）：林烬在渡口查清沉船来历；卷末：海图在苏晚手里\n- 第 2 卷/);
    expect(p.included).toContainEqual({ label: "第 2 卷回顾", protected: true });
    expect(p.included).toContainEqual({ label: "第 1 卷回顾", protected: false });
    expect(p.text).toMatch(/第 20 章：第20章，林烬/);
    expect(p.text).not.toMatch(/第 12 章：第12章/);
    expect(p.text).not.toMatch(/第12章第1件事/);
    expect(p.text).not.toMatch(/过客12号/);
    expect(p.archived).toBeGreaterThan(40);
    expect(p.omitted).toEqual([]);
    const asked = assembleContext(store, { bookId: book, chapter: 21, budget: 20000, query: "过客12号又回来了" });
    expect(asked.text).toMatch(/npc12「过客12号」/);
    expect(asked.text).toMatch(/第 12 章：第12章/);
  });

  it("keeps the previous chapter in full even when it closed a folded volume, and ignores recaps of volumes not yet finished", () => {
    book30([recap(2, 20, "第二卷回顾"), recap(3, 30, "第三卷回顾")]);
    const p = assembleContext(store, { bookId: book, chapter: 21, budget: 20000, query: "" });
    expect(p.text).toMatch(/第 20 章：第20章/);
    expect(p.text).toMatch(/第20章第1件事/);
    expect(p.text).not.toMatch(/第三卷回顾/);
    expect(p.text).toMatch(/第2章第1件事/);
    expect(p.text).not.toMatch(/第12章第1件事/);
  });

  it("leaves far fewer items out of a long book once its volumes are folded", () => {
    const omittedAt = (recaps: Change[]) => {
      book = store.createBook(`长篇${recaps.length}`).id;
      book30(recaps, 5, 29);
      return assembleContext(store, { bookId: book, chapter: 30, budget: 6000, query: "" });
    };
    const plain = omittedAt([]), folded = omittedAt([1, 2, 3, 4, 5].map((v) => recap(v, v * 5, `第${v}卷回顾`)));
    expect(plain.omitted.length).toBeGreaterThan(100);
    expect(folded.omitted.length).toBeLessThan(plain.omitted.length / 2);
    expect(folded.text).toMatch(/第 5 卷（第 21–25 章）：第5卷回顾/);
    expect(folded.tokens).toBeLessThanOrEqual(6000);
  });
});

it("gives each step its own part of the method, marked as method only", () => {
  const packs = loadSkillPacks(SKILLS_DIR);
  expect(packs.zh.extract.text).toMatch(/Hook identity and lifecycle/);
  expect(packs.zh.extract.text).not.toMatch(/Dialogue carries pressure/);
  const own = new Set(["import", "continue", "fanfic", "sidestory", "imitation", "breakdown", "works"]);
  for (const [name, p] of Object.entries(packs["en-zh"])) expect(p.text).toMatch(own.has(name) ? /Arc 的方法说明[\s\S]*不授予任何权限/ : /InkOS \(AGPL-3\.0\)[\s\S]*grants no permission/);
  for (const [name, p] of Object.entries(packs.zh)) expect(p.text).toMatch(own.has(name) ? /Arc 的方法说明[\s\S]*不授予任何权限/ : /InkOS（AGPL-3\.0）[\s\S]*不授予任何权限/);
});

it("upgrades an R1 database in place and keeps its data", () => {
  const path = join(dir, "v2.db"), old = new DatabaseSync(path);
  old.exec(`${SCHEMA}; PRAGMA user_version = 2;`);
  old.exec("INSERT INTO books (id,title) VALUES ('b','旧书'); INSERT INTO preferences (topic,rule,status,source,evidence) VALUES ('max_sentence','{\"type\":\"max_sentence\",\"chars\":40}','candidate','author','x')");
  old.close();
  const now = openWriter(path), s = new Store(now);
  expect([s.books()[0]!.title, s.preferences().length, s.jobs("b")]).toEqual(["旧书", 1, []]);
  expect(commit(s, "b", content([secret("s")]))).toBe(1);
  now.close();
});

describe("agy CLI adapter", () => {
  const request = { purpose: "t", system: "系统", prompt: "提示", maxOutputTokens: 1000, jsonSchema: { type: "object" } };
  const run = async (stdout: object | string, extra: Partial<RunResult> = {}) => {
    const ledger = new Ledger(join(dir, `q${Math.random()}.db`)), seen: RunRequest[] = [];
    const call = createAgyCli({ ledger, env: { PATH: "/bin", ANTHROPIC_API_KEY: "x" }, runner: async (r) => { seen.push(r); return { code: 0, stderr: "", ended: "exit", stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout), ...extra }; } }).call;
    const outcome = await call(request).then((reply) => ({ reply, error: undefined }), (error: { code: string; outcomeUnknown: boolean }) => ({ reply: undefined, error }));
    const used = ledger.used(); ledger.close();
    return { ...outcome, used, seen: seen[0]! };
  };
  it("passes the schema, cannot approve tools, and charges actual usage", async () => {
    const { reply, used, seen } = await run({ status: "SUCCESS", response: '{"a":1}', usage: { input_tokens: 10113, output_tokens: 175, cache_read_tokens: 100 } });
    expect([reply?.text, used]).toEqual(['{"a":1}', 10288]);
    expect(seen.args).toEqual(expect.arrayContaining(["--sandbox", "--disable-slash-commands", "--json-schema"]));
    expect(seen.args).not.toContain("--dangerously-skip-permissions");
    expect(seen.env.ANTHROPIC_API_KEY).toBeUndefined();
  });
  it.each([
    [{ status: "ERROR", error: "invalid model selection" }, {}, "UNAVAILABLE", false, 0],
    [{ status: "ERROR", error: "x" }, { stderr: "AGY_ERROR: RESOURCE_EXHAUSTED" }, "RATE_LIMITED", false, 0],
    [{ status: "ERROR", error: "print timeout after 50ms", usage: { input_tokens: 0, output_tokens: 0 } }, { code: 3 }, "TIMEOUT", true, estimateAgyCall(request)],
    ["", { code: 1 }, "FAILED", true, estimateAgyCall(request)],
  ] as const)("maps %j to the right error and charge", async (stdout, extra, code, outcomeUnknown, charged) => {
    const r = await run(stdout, extra);
    expect(r.error).toMatchObject({ code, outcomeUnknown });
    expect(r.used).toBe(charged);
  });
});

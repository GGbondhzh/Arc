import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createEngine, type Engine } from "../src/engine/app.ts";
import { CHARTS, parseFanqie, parseJinjiang, parseQimao, parseZongheng } from "../src/engine/market/charts.ts";
import { marketChecks, marketNumbers, structureProblems, type CheckSource } from "../src/engine/market/checks.ts";
import { checkPublicUrl, fetchPublicPage, htmlToText, robotsAllows, type Fetch } from "../src/engine/market/page.ts";
import { DEFAULT_SETTINGS } from "../src/shared/domain.ts";
import type { MarketFindings, Method, Output } from "../src/shared/ipc.ts";

const SKILLS = join(import.meta.dirname, "..", "assets", "inkos-skills");
let dir = "", engine: Engine | undefined;
afterEach(() => { engine?.shutdown(); engine = undefined; if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

type Site = Record<string, { status?: number; body: string | Uint8Array; type?: string }>;
const site = (pages: Site, seen: string[] = []): Fetch => async (url) => {
  seen.push(url);
  const page = pages[url];
  if (!page) return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  return new Response(page.body as BodyInit, { status: page.status ?? 200, headers: { "content-type": page.type ?? "text/html; charset=utf-8" } });
};
const start = (fetch: Fetch = site({}), reuse = false) => {
  if (!reuse) dir = mkdtempSync(join(tmpdir(), "arc-market-"));
  engine = createEngine({ dataDir: dir, skillsDir: SKILLS, scriptedDelayMs: 0, emit: () => {}, key: async () => null, fetch });
  engine.setKeys({ deepseek: true, gemini: false });
  return engine;
};
async function ok<M extends Method>(e: Engine, method: M, input: unknown): Promise<Output<M>> {
  const r = await e.dispatch(method, input);
  if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
  return r.value as Output<M>;
}

const LIST = "1. 雾港旧案｜作者甲｜悬疑｜在读 22.5万\n2. 沉钟记｜作者乙｜悬疑｜在读 18万\n统计时间截止至 12-16 24:00";
const findings = (over: Partial<MarketFindings> = {}): MarketFindings => ({
  evidence: [{ id: "E1", source: "S1", quote: "雾港旧案｜作者甲｜悬疑｜在读 22.5万", window: "12-16" }, { id: "E2", source: "S2", quote: "新书榜前十里悬疑占 3 席", window: null }],
  interpretations: [{ id: "I1", cites: ["E1", "E2"], claim: "悬疑头部在读达到 22.5万", confidence: "mid", alternative: "可能是推荐位带来的" }],
  recommendations: [
    { id: "R1", cites: ["I1"], direction: "旧案重查", mechanism: "信息差", counterSignal: "评论嫌慢", saturationRisk: "撞车多", avoid: [] },
    { id: "R2", cites: ["I1"], direction: "手艺群像", mechanism: "真实感", counterSignal: "被跳读", saturationRisk: "像说明文", avoid: [] },
  ],
  gaps: ["看不到落榜作品"], questions: [],
  cards: { positioning: "面向解谜读者", tropes: "旧案重查", structure: "每卷三段", style: "短句" },
  ...over,
});
const sources = (): CheckSource[] => [
  { key: "S1", text: LIST, titles: ["雾港旧案", "沉钟记"], windowEnd: null, fetchedAt: new Date().toISOString() },
  { key: "S2", text: "本周新书榜前十里悬疑占 3 席。", titles: [], windowEnd: null, fetchedAt: new Date().toISOString() },
];
const codes = (f: MarketFindings, s = sources()) => marketChecks(f, s).map((c) => c.code);

describe("market rules", () => {
  it("passes a clean report", () => {
    expect(codes(findings())).toEqual([]);
  });
  it("finds market numbers but leaves plain chapter counts alone", () => {
    expect(marketNumbers("在读 22.5万，第3名，月票 1,200票，每三章一个钩子，30%")).toEqual(["22.5万", "第3名", "1200票", "30%"]);
  });
  it("blocks numbers in a report with no material", () => {
    const f = findings({ evidence: [], interpretations: [], recommendations: findings().recommendations.map((r) => ({ ...r, cites: [], direction: `${r.direction}，在读能到 50万` })) });
    expect(codes(f, [])).toContain("L0_HAS_NUMBER");
    expect(codes(findings({ evidence: [], interpretations: [], recommendations: findings().recommendations.map((r) => ({ ...r, cites: [] })) }), [])).toEqual([]);
  });
  it("blocks quotes that are not in the material and numbers that are not in the cited evidence", () => {
    expect(codes(findings({ evidence: [{ id: "E1", source: "S1", quote: "雾港旧案在读 99万", window: null }, findings().evidence[1]!] }))).toContain("EVIDENCE_NOT_FOUND");
    expect(codes(findings({ interpretations: [{ ...findings().interpretations[0]!, claim: "悬疑头部在读超过 30万" }] }))).toContain("NUMBER_UNGROUNDED");
    expect(codes(findings({ cards: { ...findings().cards, positioning: "目标 100万 在读" } }))).toContain("NUMBER_UNGROUNDED");
  });
  it("marks single-source claims, title leaks and stale material as warnings", () => {
    const checks = marketChecks(findings({
      interpretations: [{ ...findings().interpretations[0]!, cites: ["E1"] }],
      cards: { ...findings().cards, tropes: "学雾港旧案那样开局" },
    }), [{ ...sources()[0]!, fetchedAt: "2020-01-01T00:00:00Z" }, { ...sources()[1]!, windowEnd: "12-17 24:00" }]);
    expect(checks.filter((c) => c.level === "warn").map((c) => c.code).sort()).toEqual(["SINGLE_SOURCE_MARKET_CLAIM", "STALE_EVIDENCE", "TITLE_LEAK"]);
  });
  it("requires two directions, counter-signals and blind spots", () => {
    expect(codes(findings({ recommendations: [findings().recommendations[0]!] }))).toContain("ONE_DIRECTION");
    expect(codes(findings({ gaps: [] }))).toContain("SURVIVORSHIP_GAP");
    expect(codes(findings({ recommendations: findings().recommendations.map((r) => ({ ...r, counterSignal: " " })) }))).toContain("NO_COUNTER_SIGNAL");
  });
  it("rejects references to ids that do not exist", () => {
    expect(structureProblems(findings({ evidence: [{ ...findings().evidence[0]!, source: "S9" }, findings().evidence[1]!] }), new Set(["S1", "S2"]))).toEqual(["证据 E1 引用的资料 S9 不存在"]);
    expect(structureProblems(findings({ recommendations: findings().recommendations.map((r) => ({ ...r, cites: ["I7"] })) }), new Set(["S1", "S2"]))).toHaveLength(2);
  });
});

describe("opening one public page", () => {
  it("reads robots rules like a crawler would", () => {
    const robots = "User-agent: *\nDisallow: /sp\nAllow: /sp/open\n\nUser-agent: BadBot\nDisallow: /";
    expect(robotsAllows(robots, "/rank")).toBe(true);
    expect(robotsAllows(robots, "/sp/x")).toBe(false);
    expect(robotsAllows(robots, "/sp/open/1")).toBe(true);
    expect(robotsAllows("User-agent: *\nDisallow: /", "/rank")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow:", "/rank")).toBe(true);
  });
  it("only opens public addresses", () => {
    for (const bad of ["ftp://a.com/x", "http://localhost:3000", "http://127.0.0.1/", "http://192.168.1.2/", "http://[::1]/", "http://user:pw@a.com/", "http://intranet/"]) expect(() => checkPublicUrl(bad)).toThrow();
    expect(checkPublicUrl("https://www.example.com/rank#top").href).toBe("https://www.example.com/rank");
  });
  it("stops at robots, challenge pages and empty pages and asks for a paste instead", async () => {
    const url = "https://a.example.com/rank";
    await expect(fetchPublicPage(site({ "https://a.example.com/robots.txt": { body: "User-agent: *\nDisallow: /rank", type: "text/plain" } }), url)).rejects.toMatchObject({ details: { needsPaste: true, reason: "robots_disallow" } });
    await expect(fetchPublicPage(site({ "https://a.example.com/robots.txt": { status: 202, body: "<script src=/C2WF946J0/probe.js></script>" } }), url)).rejects.toMatchObject({ details: { reason: "robots_blocked" } });
    await expect(fetchPublicPage(site({ [url]: { status: 202, body: "<html><script src=/C2WF946J0/probe.js></script></html>" } }), url)).rejects.toMatchObject({ details: { reason: "challenge" } });
    await expect(fetchPublicPage(site({ [url]: { body: "<html><body><div id=app></div></body></html>" } }), url)).rejects.toMatchObject({ details: { reason: "empty" } });
  });
  it("decodes GB pages, drops scripts and notes hidden-font text without decoding it", async () => {
    const url = "https://b.example.com/top.php";
    const gb = Uint8Array.from([...Buffer.from("<html><head><meta charset=gb2312><title>榜</title></head><body><p>"), 0xd0, 0xfc, 0xd2, 0xc9, ...Buffer.from(" monthly chart, the first book on the list is a long mystery serial</p><script>var x=1</script></body></html>")]);
    const seen: string[] = [];
    const page = await fetchPublicPage(site({ [url]: { body: gb, type: "text/html" } }, seen), url);
    expect(page.text).toContain("悬疑 monthly chart");
    expect(page.text).not.toContain("var x");
    expect(seen).toEqual(["https://b.example.com/robots.txt", url]);
    const hidden = await fetchPublicPage(site({ [url]: { body: `<p>书名：${"\uE001".repeat(60)} 在读 22.5万，统计时间截止至 12-16 24:00，以下是榜单说明文字</p>` } }), url);
    expect(hidden.notes.join("")).toContain("不会破解");
    expect(hidden.text).not.toMatch(/[\uE000-\uF8FF]/);
  });
  it("turns table rows into readable lines", () => {
    expect(htmlToText("<table><tr><td>1</td><td>雾港&amp;旧案</td></tr></table>")).toBe("1 | 雾港&旧案 |");
  });
});

describe("market radar in the engine", () => {
  it("analyzes pasted material without touching the story, then fills cards only through an author-confirmed change", async () => {
    const e = start();
    const book = await ok(e, "books.create", { title: "渡口" });
    const pasted = await ok(e, "market.sources.paste", { title: "番茄悬疑榜", text: LIST, origin: "first_party", platform: "番茄", url: null });
    expect(pasted).toMatchObject({ tier: "user_pasted", chars: expect.any(Number) });
    const report = await ok(e, "market.analyze", { scope: "book", bookId: book.id, brief: "看看悬疑题材有哪些方向", sourceIds: [pasted.id] });
    expect(report).toMatchObject({ scope: "book", bookId: book.id, evidenceBased: true, backend: "deepseek-flash", blocks: 0 });
    expect(report.tokens).toBeGreaterThan(0);
    expect(report.findings.evidence[0]).toMatchObject({ source: "S1" });
    expect(report.sources.map((s) => s.id)).toEqual([pasted.id]);
    expect(await ok(e, "proposals.list", { bookId: book.id })).toEqual([]);
    expect(await ok(e, "preferences.list", {})).toEqual([]);
    expect(await ok(e, "jobs.list", { bookId: book.id })).toEqual([]);

    const proposal = await ok(e, "market.apply", { reportId: report.id, bookId: book.id, cards: { ...report.findings.cards, style: "" } });
    expect(proposal).toMatchObject({ status: "awaiting_author", source: "author", changes: 3 });
    expect((await ok(e, "facts.list", { bookId: book.id })).entities).toEqual([]);
    expect((await ok(e, "market.reports.get", { id: report.id })).applied).toEqual([expect.objectContaining({ bookId: book.id, proposalId: proposal.id })]);
    const detail = await ok(e, "proposals.get", { proposalId: proposal.id });
    await ok(e, "proposals.confirm", { proposalId: proposal.id, contentHash: detail.contentHash });
    const ids = (await ok(e, "facts.list", { bookId: book.id })).entities.map((x) => x.id).sort();
    expect(ids).toEqual(["card-positioning", "card-structure", "card-tropes"]);
    expect(await e.dispatch("market.apply", { reportId: report.id, bookId: book.id, cards: report.findings.cards })).toMatchObject({ ok: true, value: { changes: 1 } });
  });

  it("runs a no-material analysis for picking a topic and keeps it free of evidence", async () => {
    const e = start();
    const report = await ok(e, "market.analyze", { scope: "topic", bookId: null, brief: "想写悬疑，还没定题材", sourceIds: [] });
    expect(report).toMatchObject({ evidenceBased: false, bookId: null, blocks: 0 });
    expect(report.findings.evidence).toEqual([]);
    expect(await ok(e, "market.reports.list", {})).toHaveLength(1);
  });

  it("refuses to analyze without the model's key and hides sources without deleting them", async () => {
    const e = start();
    e.setKeys({ deepseek: false, gemini: false });
    expect(await e.dispatch("market.analyze", { scope: "topic", bookId: null, brief: "想写悬疑", sourceIds: [] })).toMatchObject({ ok: false, error: { code: "INVALID", details: { missingKeys: ["deepseek"] } } });
    const s = await ok(e, "market.sources.paste", { title: "笔记", text: "这是一段足够长的资料文字，用来测试隐藏功能。", origin: "report", platform: null, url: null });
    await ok(e, "market.sources.hide", { id: s.id });
    expect(await ok(e, "market.sources.list", {})).toEqual([]);
    expect(await ok(e, "market.sources.get", { id: s.id })).toMatchObject({ id: s.id });
  });

  it("fetches one page the author asked for and stores only the text", async () => {
    const url = "https://c.example.com/report";
    const e = start(site({ [url]: { body: `<html><head><title>年度报告</title></head><body><article>${"网络文学用户规模持续增长。".repeat(10)}</article><script>track()</script></body></html>` } }));
    const s = await ok(e, "market.sources.fetch", { url, origin: "report" });
    expect(s).toMatchObject({ tier: "user_url", title: "年度报告", url, platform: "c.example.com" });
    const detail = await ok(e, "market.sources.get", { id: s.id });
    expect(detail.text).not.toContain("<");
    expect(detail.text).not.toContain("track");
    expect(await e.dispatch("market.sources.fetch", { url: "http://127.0.0.1/x", origin: "report" })).toMatchObject({ ok: false, error: { code: "INVALID" } });
  });

  it("keeps market tables append-only and defaults the analysis model to DeepSeek Flash", async () => {
    const e = start();
    const s = await ok(e, "market.sources.paste", { title: "笔记", text: "这是一段足够长的资料文字，用来测试只追加。", origin: "report", platform: null, url: null });
    expect((await ok(e, "settings.get", {})).market).toEqual({ backend: "deepseek-flash", effort: "low" });
    e.shutdown(); engine = undefined;
    const db = new DatabaseSync(join(dir, "arc.db"));
    expect(() => db.exec(`DELETE FROM market_sources WHERE id='${s.id}'`)).toThrow(/ARC_APPEND_ONLY/);
    expect(() => db.exec(`UPDATE market_sources SET text='x' WHERE id='${s.id}'`)).toThrow(/ARC_APPEND_ONLY/);
    const { market: _, ...legacy } = DEFAULT_SETTINGS;
    db.exec(`INSERT INTO settings (id,value) VALUES (1,'${JSON.stringify(legacy)}')`);
    db.close();
    const again = start(site({}), true);
    expect((await ok(again, "settings.get", {})).market).toEqual(DEFAULT_SETTINGS.market);
  });
});

const fixture = (name: string) => readFileSync(join(import.meta.dirname, "fixtures", "market", `${name}.html`), "utf8");

describe("public chart pages", () => {
  it("reads Zongheng ranks with their vote units", () => {
    const r = parseZongheng(fixture("zongheng"));
    expect(r.entries[0]).toEqual({ rank: 1, title: "无敌天命", author: "青鸾峰上", category: "按月票排", words: null, metric: "10648 月票", blurb: null });
    expect(r.entries.map((e) => e.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
  it("reads Qimao titles, categories, length and heat", () => {
    const r = parseQimao(fixture("qimao"));
    expect(r.entries[0]).toMatchObject({ rank: 1, title: "盖世神医", author: "狐颜乱语", category: "都市·都市高武", words: "连载中 952.01万字", metric: "111.4万 热度" });
    expect(r.text).toContain("基于昨日书籍热度排行");
  });
  it("reads Fanqie ranks and readers but never the hidden titles", () => {
    const r = parseFanqie(fixture("fanqie"), { id: "539", label: "悬疑脑洞", url: "" });
    expect(r.windowEnd).toBe("12-17 24:00");
    expect(r.entries[0]).toEqual({ rank: 1, title: "", author: null, category: "悬疑脑洞", words: "连载中", metric: "在读 372万", blurb: null });
    expect(r.text).toContain("仅排1000在读以上的作品");
    expect(JSON.stringify(r)).not.toMatch(/[\uE000-\uF8FF]/);
  });
  it("reads the Jinjiang monthly table", () => {
    const r = parseJinjiang(fixture("jinjiang"));
    expect(r.entries[0]).toMatchObject({ rank: 1, title: "明月独照我", author: "春风榴火", category: "原创-言情-近代现代-爱情", words: "连载 134699字", metric: "积分 1,336,756,096" });
    expect(r.entries).toHaveLength(3);
  });
  it("only lists whitelisted public pages and never Qidian", () => {
    expect(CHARTS.map((c) => new URL(c.url).hostname).sort()).toEqual(["fanqienovel.com", "fanqienovel.com", "fanqienovel.com", "fanqienovel.com", "www.jjwxc.net", "www.qimao.com", "www.zongheng.com"]);
    expect(CHARTS.flatMap((c) => c.variants?.map((v) => new URL(v.url).hostname) ?? []).every((h) => h === "fanqienovel.com")).toBe(true);
  });

  it("refreshes a chart at most once a day and says so when the page changed", async () => {
    const seen: string[] = [];
    const e = start(site({
      "https://fanqienovel.com/robots.txt": { body: "User-agent: *\nAllow: /", type: "text/plain" },
      "https://fanqienovel.com/rank/1_2_539": { body: fixture("fanqie") },
      "https://www.qimao.com/paihang": { body: "<html><body><p>页面改版了，这里没有榜单，只有一段足够长的说明文字用于测试，再多写几个字让它超过四十个字。</p></body></html>" },
    }, seen));
    expect(await e.dispatch("market.charts.refresh", { id: "fanqie-male-read", variant: null })).toMatchObject({ ok: false, error: { code: "INVALID" } });
    const first = await ok(e, "market.charts.refresh", { id: "fanqie-male-read", variant: "539" });
    expect(first).toMatchObject({ cached: false, source: { tier: "observed", chart: "fanqie-male-read:539", title: "番茄·男频阅读榜·悬疑脑洞", windowEnd: "12-17 24:00", entryCount: 2 } });
    expect(first.source.notes).toHaveLength(1);
    const again = await ok(e, "market.charts.refresh", { id: "fanqie-male-read", variant: "539" });
    expect(again).toMatchObject({ cached: true, source: { id: first.source.id } });
    expect(seen.filter((u) => u.includes("/rank/"))).toHaveLength(1);
    expect((await ok(e, "market.charts.list", {})).find((c) => c.id === "fanqie-male-read")?.fetched).toEqual([expect.objectContaining({ variant: "539", sourceId: first.source.id })]);
    expect(await e.dispatch("market.charts.refresh", { id: "qimao-boy-hot", variant: null })).toMatchObject({ ok: false, error: { code: "CONFLICT", details: { needsPaste: true, reason: "parse_failed" } } });
    const report = await ok(e, "market.analyze", { scope: "topic", bookId: null, brief: "番茄悬疑脑洞现在什么情况", sourceIds: [first.source.id] });
    expect(report.checks.filter((c) => c.level === "block")).toEqual([]);
  });
});

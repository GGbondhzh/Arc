import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CHARTS, checkPublicUrl, diffEntries, expandKeys, fetchPublicPage, htmlToText, listCharts, parseFanqie, parseJinjiang, parseQimao, parseZongheng, parseBaiduHot, parseBilibiliHot, parseToutiaoHot, previousSnapshot, robotsAllows, runDaily, runTrends, trendHistory, type ChartEntry, type Fetch } from "../src/index.ts";

type Site = Record<string, { status?: number; body: string | Uint8Array; type?: string }>;
const site = (pages: Site, seen: string[] = []): Fetch => async (url) => {
  seen.push(url);
  const page = pages[url];
  if (!page) return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  return new Response(page.body as BodyInit, { status: page.status ?? 200, headers: { "content-type": page.type ?? "text/html; charset=utf-8" } });
};
const fixture = (name: string, ext = "html") => readFileSync(join(import.meta.dirname, "fixtures", `${name}.${ext}`), "utf8");
let dir = "";
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ""; });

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
});

describe("entry diff", () => {
  const e = (rank: number, title: string, metric: string): ChartEntry => ({ rank, title, author: null, category: null, words: null, metric, blurb: null });
  it("finds entered, dropped and moved books by title", () => {
    const d = diffEntries([e(1, "乙", "120"), e(2, "丁", "90"), e(3, "《甲》", "70")], [e(1, "甲", "100"), e(2, "乙", "80"), e(3, "丙", "60")]);
    expect(d.entered).toEqual([{ rank: 2, title: "丁", metric: "90" }]);
    expect(d.dropped).toEqual([{ rank: 3, title: "丙", metric: "60" }]);
    expect(d.movers.map((m) => [m.title, m.delta])).toEqual([["《甲》", -2], ["乙", 1]]);
  });
  it("compares rank slots when titles are hidden", () => {
    const d = diffEntries([e(1, "", "在读 372万")], [e(1, "", "在读 300万")]);
    expect(d).toMatchObject({ named: false, entered: [], slots: [{ rank: 1, prevMetric: "在读 300万", metric: "在读 372万" }] });
  });
});

describe("daily snapshots", () => {
  const zongheng = { "https://www.zongheng.com/robots.txt": { body: "User-agent: *\nAllow: /", type: "text/plain" }, "https://www.zongheng.com/rank": { body: fixture("zongheng") } };
  const fanqie = { "https://fanqienovel.com/robots.txt": { body: "User-agent: *\nAllow: /", type: "text/plain" }, "https://fanqienovel.com/rank/1_2_539": { body: fixture("fanqie") }, "https://fanqienovel.com/rank/1_2_1141": { body: fixture("fanqie") } };
  const at = (iso: string) => () => new Date(iso);

  it("lists every chart and expands a chart id into its categories", () => {
    expect(listCharts().filter((c) => !c.key.includes(":")).map((c) => c.key)).toEqual(["zongheng-default", "qimao-boy-hot", "jinjiang-month"]);
    expect(expandKeys(["fanqie-male-read"]).every((k) => k.startsWith("fanqie-male-read:"))).toBe(true);
    expect(expandKeys(["fanqie-male-read"]).length).toBeGreaterThan(5);
    expect(() => expandKeys(["qidian"])).toThrow("没有这个榜单");
  });

  it("stores one snapshot a day, reuses it, reports failures and diffs against the last day", async () => {
    dir = mkdtempSync(join(tmpdir(), "arc-radar-"));
    const seen: string[] = [];
    const first = await runDaily({ dir, keys: ["zongheng-default", "qimao-boy-hot", "fanqie-male-read:539", "fanqie-male-read:1141"], fetch: site({ ...zongheng, ...fanqie }, seen), now: at("2026-12-18T04:00:00"), pauseMs: 0 });
    expect(first).toMatchObject({ date: "2026-12-18", ok: 3, failed: 1 });
    expect(first.charts.find((c) => c.key === "qimao-boy-hot")).toMatchObject({ status: "failed", file: null, error: { code: "CONFLICT" } });
    expect(first.charts.every((c) => c.diff === null)).toBe(true);
    expect(seen.filter((u) => u === "https://fanqienovel.com/robots.txt")).toHaveLength(1);
    const agent: string[] = [];
    const again = await runDaily({ dir, keys: ["zongheng-default"], fetch: async (url, init) => { agent.push(init.headers["user-agent"] ?? ""); return site(zongheng)(url, init); }, now: at("2026-12-18T09:00:00"), pauseMs: 0 });
    expect(again.charts[0]).toMatchObject({ status: "cached", entries: 10 });
    expect(agent).toEqual([]);
    const changed = fixture("zongheng").replaceAll("无敌天命", "新来的书");
    const next = await runDaily({ dir, keys: ["zongheng-default"], fetch: async (url, init) => { agent.push(init.headers["user-agent"] ?? ""); return site({ ...zongheng, "https://www.zongheng.com/rank": { body: changed } })(url, init); }, now: at("2026-12-19T04:00:00"), pauseMs: 0 });
    expect(agent.every((a) => a.includes("ArcNextRadar"))).toBe(true);
    expect(next.charts[0]!.diff).toMatchObject({ previousDate: "2026-12-18", entered: [{ title: "新来的书" }], dropped: [{ title: "无敌天命" }] });
    expect(previousSnapshot(dir, "2026-12-19", "zongheng-default")?.date).toBe("2026-12-18");
    expect(JSON.parse(readFileSync(join(dir, "latest.json"), "utf8"))).toEqual({ date: "2026-12-19", summary: join("2026-12-19", "summary.json") });
  });
});

describe("hot words", () => {
  const baidu = fixture("trends-baidu"), bili = fixture("trends-bilibili", "json");
  const toutiao = fixture("trends-toutiao", "json").replace("高层住宅未来怎么办", "正常咖啡杯到姚明手里 秒变mini杯！");
  const hot = (over: Record<string, string> = {}) => site({
    "https://s.search.bilibili.com/robots.txt": { body: "{}", type: "application/json" },
    "https://s.search.bilibili.com/main/hotword": { body: over["bili"] ?? bili, type: "" },
    "https://top.baidu.com/board?tab=realtime": { body: over["baidu"] ?? baidu },
    "https://www.toutiao.com/robots.txt": { body: "User-agent: *\nDisallow: /trending/", type: "text/plain" },
    "https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc": { body: over["toutiao"] ?? toutiao, type: "application/json" },
  });

  it("reads Baidu, Bilibili and Toutiao hot lists", () => {
    expect(parseBaiduHot(baidu)[2]).toMatchObject({ rank: 3, word: "正常咖啡杯到姚明手里秒变mini杯", tag: null });
    expect(parseBaiduHot(baidu)[0]!.desc).toBeTruthy();
    expect(parseBilibiliHot(JSON.parse(bili))[0]).toEqual({ rank: 1, word: "再看亿遍你的B站年度报告", heat: 4971814, tag: null, desc: null });
    expect(parseToutiaoHot(JSON.parse(toutiao))[1]).toMatchObject({ rank: 2, word: "中国好声音女歌手伍佳丽病逝 年仅40岁", tag: "新" });
    expect(parseBaiduHot("<html></html>")).toEqual([]);
  });

  it("keeps one list per source a day and finds new, returning, lasting and cross-platform words", async () => {
    dir = mkdtempSync(join(tmpdir(), "arc-trends-"));
    const at = (iso: string) => () => new Date(iso);
    const day1 = await runTrends({ dir, fetch: hot(), now: at("2026-12-16T08:00:00") });
    expect(day1).toMatchObject({ ok: 3, failed: 0 });
    expect(day1.fresh.length).toBe(day1.sources.reduce((n, s) => n + s.items, 0) - day1.crossSource.length);
    expect(day1.crossSource.map((r) => [r.key, r.sources])).toEqual([["正常咖啡杯到姚明手里秒变mini杯", ["baidu-realtime", "toutiao-hot"]]]);
    const again = await runTrends({ dir, fetch: async () => { throw new Error("no network"); }, now: at("2026-12-16T20:00:00") });
    expect(again.sources.every((s) => s.status === "cached")).toBe(true);
    const newBili = bili.replaceAll("再看亿遍你的B站年度报告", "这个梗今天才火");
    await runTrends({ dir, sources: ["bilibili-hot"], fetch: hot({ bili: newBili }), now: at("2026-12-17T08:00:00") });
    const day3 = await runTrends({ dir, fetch: hot(), now: at("2026-12-19T08:00:00") });
    expect(day3.fresh).toEqual([]);
    expect(day3.returning.map((r) => r.word)).toContain("再看亿遍你的B站年度报告");
    expect(day3.lasting[0]).toMatchObject({ days: 3, firstSeen: "2026-12-16", lastSeen: "2026-12-19" });
    expect(trendHistory(dir, "2026-12-19").find((r) => r.word === "这个梗今天才火")).toMatchObject({ days: 1, sources: ["bilibili-hot"] });
    const broken = await runTrends({ dir, sources: ["toutiao-hot"], force: true, fetch: hot({ toutiao: "{\"data\":[]}" }), now: at("2026-12-19T09:00:00") });
    expect(broken.sources[0]).toMatchObject({ status: "failed", error: { reason: "parse_failed" } });
  });
});

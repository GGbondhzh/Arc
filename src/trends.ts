import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { localDate } from "./daily.ts";
import { RadarError } from "./errors.ts";
import { decodeEntities, fetchPublicJson, fetchPublicPage, type Fetch } from "./page.ts";

export const TRENDS_VERSION = 1;
const HISTORY_DAYS = 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface TrendItem { rank: number; word: string; heat: number | null; tag: string | null; desc: string | null }
export interface TrendSource { id: string; platform: string; name: string; url: string; note: string; kind: "html" | "json"; parse: (body: unknown) => TrendItem[] }
export interface TrendSnapshot { version: number; source: string; platform: string; name: string; url: string; date: string; fetchedAt: string; items: TrendItem[] }

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? decodeEntities(v).replace(/\s+/g, " ").trim() : null);
const num = (v: unknown): number | null => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const ranked = (items: Array<Omit<TrendItem, "rank"> | null>): TrendItem[] => items.filter((i): i is Omit<TrendItem, "rank"> => i !== null && i.word.length > 0).map((i, n) => ({ rank: n + 1, ...i }));

export function parseBaiduHot(html: unknown): TrendItem[] {
  const data = /<!--s-data:([\s\S]*?)-->/.exec(String(html))?.[1];
  if (!data) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(data); } catch { return []; }
  const card = list(record(record(parsed)["data"])["cards"]).map(record).find((c) => list(c["content"]).length > 0);
  return ranked(list(card?.["content"]).map(record).map((x) => {
    const word = text(x["word"]) ?? text(x["query"]);
    return word ? { word, heat: num(x["hotScore"]), tag: null, desc: text(x["desc"]) } : null;
  }));
}

export function parseBilibiliHot(json: unknown): TrendItem[] {
  return ranked(list(record(json)["list"]).map(record).sort((a, b) => (num(a["pos"]) ?? 0) - (num(b["pos"]) ?? 0)).map((x) => {
    const word = text(x["show_name"]) ?? text(x["keyword"]);
    return word ? { word, heat: num(x["heat_score"]), tag: null, desc: null } : null;
  }));
}

const TOUTIAO_TAGS: Record<string, string> = { new: "新", hot: "热", boom: "爆" };
export function parseToutiaoHot(json: unknown): TrendItem[] {
  return ranked(list(record(json)["data"]).map(record).map((x) => {
    const word = text(x["Title"]);
    return word ? { word, heat: num(x["HotValue"]), tag: TOUTIAO_TAGS[String(x["Label"])] ?? null, desc: null } : null;
  }));
}

export const TREND_SOURCES: readonly TrendSource[] = [
  { id: "bilibili-hot", platform: "B站", name: "热搜", url: "https://s.search.bilibili.com/main/hotword", note: "B 站搜索热词，年轻向、梗最多", kind: "json", parse: parseBilibiliHot },
  { id: "baidu-realtime", platform: "百度", name: "热搜榜", url: "https://top.baidu.com/board?tab=realtime", note: "百度实时热搜，新闻与社会话题为主，带一句话说明", kind: "html", parse: parseBaiduHot },
  { id: "toutiao-hot", platform: "头条", name: "热榜", url: "https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc", note: "今日头条热榜，新闻为主，标了新、热", kind: "json", parse: parseToutiaoHot },
];

export function trendSource(id: string): TrendSource {
  const source = TREND_SOURCES.find((s) => s.id === id);
  if (!source) throw new RadarError("NOT_FOUND", `没有这个热榜：${id}`);
  return source;
}

const trendFile = (id: string) => `trends--${id}.json`;
const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
const writeJson = (file: string, value: unknown) => { const tmp = `${file}.tmp`; writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`); renameSync(tmp, file); };

export async function fetchTrends(fetcher: Fetch, id: string, now = new Date()): Promise<TrendSnapshot> {
  const source = trendSource(id);
  const body = source.kind === "json" ? await fetchPublicJson(fetcher, source.url) : (await fetchPublicPage(fetcher, source.url)).html;
  const items = source.parse(body);
  if (!items.length) throw new RadarError("CONFLICT", `没能从${source.platform}${source.name}里读出热词，可能是网站改版了`, { reason: "parse_failed" });
  return { version: TRENDS_VERSION, source: source.id, platform: source.platform, name: source.name, url: source.url, date: localDate(now), fetchedAt: now.toISOString(), items };
}

export const normWord = (word: string) => word.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");

export interface TrendSighting { date: string; source: string; rank: number; heat: number | null }
export interface TrendRecord {
  word: string; key: string; firstSeen: string; lastSeen: string; days: number; sources: string[];
  bestRank: number; peakHeat: number | null; desc: string | null; tags: string[]; sightings: TrendSighting[];
}
export interface TrendRun { source: string; platform: string; name: string; status: "fetched" | "cached" | "failed"; items: number; file: string | null; error: { code: string; reason: string | null; message: string } | null }
export interface TrendsSummary {
  version: number; date: string; startedAt: string; finishedAt: string; ok: number; failed: number; sources: TrendRun[];
  fresh: TrendRecord[]; returning: TrendRecord[]; lasting: TrendRecord[]; crossSource: TrendRecord[];
}

export function trendHistory(dir: string, until: string, days = HISTORY_DAYS): TrendRecord[] {
  if (!existsSync(dir)) return [];
  const dates = readdirSync(dir).filter((d) => DATE.test(d) && d <= until).sort().slice(-days);
  const records = new Map<string, TrendRecord>();
  for (const date of dates) {
    for (const file of readdirSync(join(dir, date)).filter((f) => f.startsWith("trends--") && f.endsWith(".json")).sort()) {
      const snap = readJson<TrendSnapshot>(join(dir, date, file));
      for (const item of snap.items) {
        const key = normWord(item.word);
        if (!key) continue;
        const r = records.get(key) ?? { word: item.word, key, firstSeen: date, lastSeen: date, days: 0, sources: [], bestRank: item.rank, peakHeat: null, desc: null, tags: [], sightings: [] };
        if (r.lastSeen !== date || r.days === 0) r.days += 1;
        r.lastSeen = date;
        r.word = item.word;
        if (!r.sources.includes(snap.source)) r.sources.push(snap.source);
        r.bestRank = Math.min(r.bestRank, item.rank);
        if (item.heat !== null && snap.source === r.sources[0]) r.peakHeat = Math.max(r.peakHeat ?? 0, item.heat);
        if (item.desc) r.desc = item.desc;
        if (item.tag && !r.tags.includes(item.tag)) r.tags.push(item.tag);
        r.sightings.push({ date, source: snap.source, rank: item.rank, heat: item.heat });
        records.set(key, r);
      }
    }
  }
  return [...records.values()];
}

export function summarizeTrends(records: readonly TrendRecord[], date: string): Pick<TrendsSummary, "fresh" | "returning" | "lasting" | "crossSource"> {
  const today = records.filter((r) => r.lastSeen === date);
  const todayRank = (r: TrendRecord) => Math.min(...r.sightings.filter((s) => s.date === date).map((s) => s.rank));
  const byRank = (a: TrendRecord, b: TrendRecord) => todayRank(a) - todayRank(b);
  const seenBefore = (r: TrendRecord) => r.sightings.some((s) => s.date < date);
  const yesterdayGap = (r: TrendRecord) => { const before = r.sightings.filter((s) => s.date < date).map((s) => s.date).sort().at(-1); return before !== undefined && before < previousDay(date); };
  return {
    fresh: today.filter((r) => r.firstSeen === date).sort(byRank),
    returning: today.filter((r) => seenBefore(r) && yesterdayGap(r)).sort(byRank),
    lasting: today.filter((r) => r.days >= 3).sort((a, b) => b.days - a.days || byRank(a, b)),
    crossSource: today.filter((r) => new Set(r.sightings.filter((s) => s.date === date).map((s) => s.source)).size >= 2).sort(byRank),
  };
}

function previousDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return localDate(new Date(y, m - 1, d - 1));
}

export interface TrendsOptions { dir: string; sources?: readonly string[]; fetch?: Fetch; now?: () => Date; force?: boolean; log?: (line: string) => void }

export async function runTrends({ dir, sources, fetch: fetcher = (url, init) => fetch(url, init), now = () => new Date(), force = false, log = () => {} }: TrendsOptions): Promise<TrendsSummary> {
  const started = now(), date = localDate(started), day = join(dir, date);
  const wanted = sources?.length ? [...new Set(sources)].map((id) => trendSource(id).id) : TREND_SOURCES.map((s) => s.id);
  mkdirSync(day, { recursive: true });
  const runs: TrendRun[] = [];
  for (const id of wanted) {
    const source = trendSource(id), file = join(day, trendFile(id));
    let status: TrendRun["status"] = "cached", error: TrendRun["error"] = null, count = 0, has = !force && existsSync(file);
    if (has) count = readJson<TrendSnapshot>(file).items.length;
    else {
      try { const snap = await fetchTrends(fetcher, id, now()); writeJson(file, snap); status = "fetched"; count = snap.items.length; has = true; }
      catch (e) {
        status = "failed";
        error = e instanceof RadarError
          ? { code: e.code, reason: typeof e.details?.["reason"] === "string" ? e.details["reason"] : null, message: e.message }
          : { code: "INTERNAL", reason: null, message: e instanceof Error ? e.message : String(e) };
      }
    }
    runs.push({ source: id, platform: source.platform, name: source.name, status, items: count, file: has ? join(date, trendFile(id)) : null, error });
    log(`${status === "failed" ? "✗" : "✓"} ${source.platform}${source.name} ${status}${error ? ` ${error.reason ?? error.code}` : ` ${count} 条`}`);
  }
  const summary: TrendsSummary = {
    version: TRENDS_VERSION, date, startedAt: started.toISOString(), finishedAt: now().toISOString(),
    ok: runs.filter((r) => r.status !== "failed").length, failed: runs.filter((r) => r.status === "failed").length, sources: runs,
    ...summarizeTrends(trendHistory(dir, date), date),
  };
  writeJson(join(day, "trends-summary.json"), summary);
  writeJson(join(dir, "trends-latest.json"), { date, summary: join(date, "trends-summary.json") });
  return summary;
}

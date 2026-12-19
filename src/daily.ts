import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CHARTS, chartById } from "./charts.ts";
import { diffEntries, type EntryDiff } from "./diff.ts";
import { RadarError } from "./errors.ts";
import { fetchPublicPage, type Fetch } from "./page.ts";
import type { ChartEntry } from "./types.ts";

export const RADAR_USER_AGENT = "Mozilla/5.0 (compatible; ArcNextRadar/0.1; one daily snapshot of public chart pages)";
export const SNAPSHOT_VERSION = 1;

export interface ChartInfo { key: string; platform: string; name: string; label: string; url: string; note: string }
export interface Snapshot {
  version: number; key: string; platform: string; label: string; url: string; date: string; fetchedAt: string;
  windowEnd: string | null; notes: string[]; entries: ChartEntry[]; text: string;
}
export interface ChartRun {
  key: string; platform: string; label: string; status: "fetched" | "cached" | "failed"; entries: number; file: string | null;
  error: { code: string; reason: string | null; message: string } | null;
  diff: (EntryDiff & { previousDate: string }) | null;
}
export interface DailySummary { version: number; date: string; startedAt: string; finishedAt: string; ok: number; failed: number; charts: ChartRun[] }

export function listCharts(): ChartInfo[] {
  return CHARTS.flatMap((c) => c.variants
    ? c.variants.map((v) => ({ key: `${c.id}:${v.id}`, platform: c.platform, name: c.name, label: `${c.name}·${v.label}`, url: v.url, note: c.note }))
    : [{ key: c.id, platform: c.platform, name: c.name, label: c.name, url: c.url, note: c.note }]);
}

export function chartByKey(key: string) {
  const at = key.indexOf(":");
  return chartById(at < 0 ? key : key.slice(0, at), at < 0 ? null : key.slice(at + 1));
}

export const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const snapshotFile = (key: string) => `${key.replace(/:/g, "--")}.json`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const withAgent = (fetcher: Fetch): Fetch => (url, init) => fetcher(url, { ...init, headers: { ...init.headers, "user-agent": RADAR_USER_AGENT } });

const sharedRobots = (fetcher: Fetch): Fetch => {
  const seen = new Map<string, Promise<Response>>();
  return (url, init) => {
    if (!url.endsWith("/robots.txt")) return fetcher(url, init);
    let reply = seen.get(url);
    if (!reply) { reply = fetcher(url, init); seen.set(url, reply); reply.catch(() => seen.delete(url)); }
    return reply.then((r) => r.clone());
  };
};

export function expandKeys(keys: readonly string[]): string[] {
  const all = listCharts();
  return [...new Set(keys.flatMap((k) => {
    const family = all.filter((c) => c.key.startsWith(`${k}:`));
    return family.length ? family.map((c) => c.key) : [chartByKey(k).key];
  }))];
}

export async function fetchChart(fetcher: Fetch, key: string, now = new Date()): Promise<Snapshot> {
  const { chart, variant, key: canonical, url, label } = chartByKey(key);
  const page = await fetchPublicPage(withAgent(fetcher), url);
  const parsed = chart.parse(page.html, variant);
  if (!parsed.entries.length) throw new RadarError("CONFLICT", `没能从${chart.platform}「${label}」页面里读出榜单，可能是网站改版了`, { reason: "parse_failed" });
  return {
    version: SNAPSHOT_VERSION, key: canonical, platform: chart.platform, label, url: page.url, date: localDate(now), fetchedAt: now.toISOString(),
    windowEnd: parsed.windowEnd, entries: parsed.entries, text: parsed.text,
    notes: [...page.notes.filter((n) => !(n.includes("特殊字体") && parsed.notes.some((x) => x.includes("特殊字体")))), ...parsed.notes],
  };
}

const readJson = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8")) as T;
const writeJson = (file: string, value: unknown) => { const tmp = `${file}.tmp`; writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`); renameSync(tmp, file); };

export function readSnapshot(dir: string, date: string, key: string): Snapshot | null {
  const file = join(dir, date, snapshotFile(key));
  return existsSync(file) ? readJson<Snapshot>(file) : null;
}

export function previousSnapshot(dir: string, before: string, key: string): Snapshot | null {
  if (!existsSync(dir)) return null;
  const dates = readdirSync(dir).filter((d) => DATE.test(d) && d < before).sort().reverse();
  for (const date of dates) { const snap = readSnapshot(dir, date, key); if (snap) return snap; }
  return null;
}

export function diffSnapshots(latest: Snapshot, previous: Snapshot): EntryDiff & { previousDate: string } {
  return { previousDate: previous.date, ...diffEntries(latest.entries, previous.entries) };
}

export interface DailyOptions { dir: string; keys?: readonly string[]; fetch?: Fetch; now?: () => Date; pauseMs?: number; force?: boolean; log?: (line: string) => void }

export async function runDaily({ dir, keys, fetch: fetcher = (url, init) => fetch(url, init), now = () => new Date(), pauseMs = 1500, force = false, log = () => {} }: DailyOptions): Promise<DailySummary> {
  const started = now(), date = localDate(started), day = join(dir, date);
  const wanted = keys?.length ? expandKeys(keys) : listCharts().map((c) => c.key);
  const shared = sharedRobots(fetcher);
  mkdirSync(day, { recursive: true });
  const runs: ChartRun[] = [];
  let lastHost = "";
  for (const key of wanted) {
    const { chart, label, url } = chartByKey(key);
    const file = join(day, snapshotFile(key));
    let snap: Snapshot | null = force ? null : readSnapshot(dir, date, key);
    let status: ChartRun["status"] = "cached", error: ChartRun["error"] = null;
    if (!snap) {
      const host = new URL(url).host;
      if (host === lastHost && pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
      lastHost = host;
      try { snap = await fetchChart(shared, key, now()); writeJson(file, snap); status = "fetched"; }
      catch (e) {
        status = "failed";
        error = e instanceof RadarError
          ? { code: e.code, reason: typeof e.details?.["reason"] === "string" ? e.details["reason"] : null, message: e.message }
          : { code: "INTERNAL", reason: null, message: e instanceof Error ? e.message : String(e) };
      }
    }
    const previous = snap ? previousSnapshot(dir, date, key) : null;
    const run: ChartRun = {
      key, platform: chart.platform, label, status, entries: snap?.entries.length ?? 0, file: snap ? join(date, snapshotFile(key)) : null, error,
      diff: snap && previous ? diffSnapshots(snap, previous) : null,
    };
    runs.push(run);
    log(`${status === "failed" ? "✗" : "✓"} ${chart.platform}·${label} ${status}${error ? ` ${error.reason ?? error.code}` : ` ${run.entries} 条`}`);
  }
  const summary: DailySummary = {
    version: SNAPSHOT_VERSION, date, startedAt: started.toISOString(), finishedAt: now().toISOString(),
    ok: runs.filter((r) => r.status !== "failed").length, failed: runs.filter((r) => r.status === "failed").length, charts: runs,
  };
  writeJson(join(day, "summary.json"), summary);
  writeJson(join(dir, "latest.json"), { date, summary: join(date, "summary.json") });
  return summary;
}

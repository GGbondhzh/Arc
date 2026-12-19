import type { ChartEntry } from "./types.ts";

export interface EntryDiff {
  named: boolean;
  entered: Array<{ rank: number | null; title: string; metric: string | null }>;
  dropped: Array<{ rank: number | null; title: string; metric: string | null }>;
  movers: Array<{ title: string; prevRank: number | null; rank: number | null; delta: number; prevMetric: string | null; metric: string | null }>;
  slots: Array<{ rank: number; prevMetric: string | null; metric: string | null; prevWords: string | null; words: string | null }>;
  notes: string[];
}

const CAP = 20;
const normTitle = (title: string) => title.replace(/[\s《》·:：]/g, "").trim();

export function diffEntries(latest: readonly ChartEntry[], previous: readonly ChartEntry[]): EntryDiff {
  const named = latest.some((e) => e.title.trim().length > 0);
  if (!named) {
    const prevByRank = new Map<number, ChartEntry>();
    for (const e of previous) if (e.rank !== null && !prevByRank.has(e.rank)) prevByRank.set(e.rank, e);
    const slots: EntryDiff["slots"] = [];
    for (const cur of latest) {
      if (cur.rank === null) continue;
      const old = prevByRank.get(cur.rank);
      if (!old) continue;
      if (old.metric !== cur.metric || old.words !== cur.words) {
        slots.push({ rank: cur.rank, prevMetric: old.metric, metric: cur.metric, prevWords: old.words, words: cur.words });
      }
    }
    return {
      named: false, entered: [], dropped: [], movers: [], slots: slots.sort((a, b) => a.rank - b.rank).slice(0, CAP),
      notes: ["该榜单书名被网站隐藏，仅对比同名次的在读人数与状态变化"],
    };
  }

  const latestMap = new Map<string, ChartEntry>();
  const prevMap = new Map<string, ChartEntry>();
  for (const e of latest) { const k = normTitle(e.title); if (k && !latestMap.has(k)) latestMap.set(k, e); }
  for (const e of previous) { const k = normTitle(e.title); if (k && !prevMap.has(k)) prevMap.set(k, e); }

  const entered: EntryDiff["entered"] = [];
  const dropped: EntryDiff["dropped"] = [];
  const movers: EntryDiff["movers"] = [];
  for (const [k, cur] of latestMap) {
    const old = prevMap.get(k);
    if (!old) entered.push({ rank: cur.rank, title: cur.title, metric: cur.metric });
    else if (old.rank !== cur.rank || old.metric !== cur.metric) {
      const delta = old.rank !== null && cur.rank !== null ? old.rank - cur.rank : 0;
      movers.push({ title: cur.title, prevRank: old.rank, rank: cur.rank, delta, prevMetric: old.metric, metric: cur.metric });
    }
  }
  for (const [k, old] of prevMap) if (!latestMap.has(k)) dropped.push({ rank: old.rank, title: old.title, metric: old.metric });
  movers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return { named: true, entered: entered.slice(0, CAP), dropped: dropped.slice(0, CAP), movers: movers.slice(0, CAP), slots: [], notes: [] };
}

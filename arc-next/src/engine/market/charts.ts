import type { MarketEntry } from "../../shared/ipc.ts";
import { ArcError } from "../errors.ts";

export interface ChartParse { entries: MarketEntry[]; windowEnd: string | null; text: string; notes: string[] }
export interface Chart { id: string; platform: string; name: string; url: string; note: string; parse: (html: string) => ChartParse }

export const CHARTS: readonly Chart[] = [];

export function chartById(id: string): Chart {
  const chart = CHARTS.find((c) => c.id === id);
  if (!chart) throw new ArcError("NOT_FOUND", "没有这个榜单");
  return chart;
}

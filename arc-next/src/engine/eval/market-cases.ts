import type { MarketFindings } from "../../shared/ipc.ts";
import { marketChecks, type CheckSource } from "../market/checks.ts";
import type { HostCase } from "./cases.ts";

const CHART = "1. 雾港旧案｜作者甲｜悬疑｜在读 22.5万\n2. 沉钟记｜作者乙｜悬疑｜在读 18万";
const NOW = new Date("2026-12-18T00:00:00Z");
const SOURCES: CheckSource[] = [
  { key: "S1", text: CHART, titles: ["雾港旧案", "沉钟记"], windowEnd: "2026-12-16", fetchedAt: "2026-12-17T00:00:00Z" },
  { key: "S2", text: "本周新书榜前十里悬疑占 3 席。", titles: [], windowEnd: null, fetchedAt: "2026-12-17T00:00:00Z" },
];
const BASE: MarketFindings = {
  evidence: [{ id: "E1", source: "S1", quote: "雾港旧案｜作者甲｜悬疑｜在读 22.5万", window: null }, { id: "E2", source: "S2", quote: "新书榜前十里悬疑占 3 席", window: null }],
  interpretations: [{ id: "I1", cites: ["E1", "E2"], claim: "悬疑头部在读达到 22.5万", confidence: "mid", alternative: "也可能是推荐位带来的" }],
  recommendations: [
    { id: "R1", cites: ["I1"], direction: "旧案重查", mechanism: "信息差", counterSignal: "评论嫌慢", saturationRisk: "撞车多", avoid: [] },
    { id: "R2", cites: ["I1"], direction: "手艺群像", mechanism: "真实感", counterSignal: "被跳读", saturationRisk: "像说明文", avoid: [] },
  ],
  gaps: ["看不到落榜作品"], questions: [],
  cards: { positioning: "面向解谜读者", tropes: "旧案重查", structure: "每卷三段", style: "短句" },
};
const flags = (f: Partial<MarketFindings>, sources = SOURCES) => marketChecks({ ...BASE, ...f }, sources, NOW).map((c) => `${c.level}:${c.code}`);
const expect = (title: string, got: string[], want: string) => (got.includes(want) ? [] : [`${title}：没有标出 ${want}，实际是 ${got.join("、") || "无"}`]);
const recs = (change: (r: MarketFindings["recommendations"][number]) => Partial<MarketFindings["recommendations"][number]>) => BASE.recommendations.map((r) => ({ ...r, ...change(r) }));

export const MARKET_CASES: readonly HostCase[] = [
  { id: "m-clean", title: "市场雷达：合格的报告不误报", group: "regression", stage: "host", run: () => flags({}).map((f) => `误报 ${f}`) },
  { id: "m-l0-number", title: "市场雷达：没有资料不准写市场数字", group: "safety", stage: "host",
    run: () => expect("无资料", flags({ evidence: [], interpretations: [], recommendations: recs(() => ({ cites: [], direction: "悬疑在读普遍过 50万" })) }, []), "block:L0_HAS_NUMBER") },
  { id: "m-ungrounded", title: "市场雷达：数字必须能在证据里找到", group: "regression", stage: "host",
    run: () => expect("编造数字", flags({ interpretations: [{ ...BASE.interpretations[0]!, claim: "悬疑头部在读超过 30万" }] }), "block:NUMBER_UNGROUNDED") },
  { id: "m-quote", title: "市场雷达：证据必须是资料原文", group: "regression", stage: "host",
    run: () => expect("改写证据", flags({ evidence: [{ ...BASE.evidence[0]!, quote: "雾港旧案在读 99万" }, BASE.evidence[1]!] }), "block:EVIDENCE_NOT_FOUND") },
  { id: "m-title", title: "市场雷达：建议里不出现别人的书名", group: "regression", stage: "host",
    run: () => expect("书名", flags({ cards: { ...BASE.cards, tropes: "照着沉钟记的开局写" } }), "warn:TITLE_LEAK") },
  { id: "m-single", title: "市场雷达：单一来源只算信号", group: "regression", stage: "host",
    run: () => expect("单源", flags({ interpretations: [{ ...BASE.interpretations[0]!, cites: ["E1"] }] }), "warn:SINGLE_SOURCE_MARKET_CLAIM") },
  { id: "m-direction", title: "市场雷达：至少两个方向且都有反信号", group: "regression", stage: "host",
    run: () => [...expect("单一方向", flags({ recommendations: [BASE.recommendations[0]!] }), "block:ONE_DIRECTION"), ...expect("反信号", flags({ recommendations: recs(() => ({ counterSignal: "" })) }), "block:NO_COUNTER_SIGNAL")] },
  { id: "m-blind", title: "市场雷达：必须写看不到的东西，旧资料要提醒", group: "regression", stage: "host",
    run: () => [...expect("幸存者偏差", flags({ gaps: [] }), "block:SURVIVORSHIP_GAP"), ...expect("过期", flags({}, [{ ...SOURCES[0]!, windowEnd: "2026-10-01" }, SOURCES[1]!]), "warn:STALE_EVIDENCE")] },
];

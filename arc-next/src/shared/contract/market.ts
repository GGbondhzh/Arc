import { z } from "zod";
import { BookCards } from "../domain.ts";
import { method } from "./define.ts";
import { bookId } from "./ids.ts";
import { ProposalSummary } from "./proposals.ts";

export const MarketTier = z.enum(["user_pasted", "user_url", "observed"]);
export type MarketTier = z.infer<typeof MarketTier>;
export const MarketOrigin = z.enum(["first_party", "third_party", "report"]);
export type MarketOrigin = z.infer<typeof MarketOrigin>;
export const MarketScope = z.enum(["topic", "book"]);
export type MarketScope = z.infer<typeof MarketScope>;

export const MarketEntry = z.strictObject({
  rank: z.int().nullable(), title: z.string(), author: z.string().nullable(), category: z.string().nullable(),
  words: z.string().nullable(), metric: z.string().nullable(), blurb: z.string().nullable(),
});
export type MarketEntry = z.infer<typeof MarketEntry>;

export const MarketSource = z.strictObject({
  id: z.string(), tier: MarketTier, origin: MarketOrigin, platform: z.string().nullable(), chart: z.string().nullable(),
  title: z.string(), url: z.string().nullable(), fetchedAt: z.string(), windowEnd: z.string().nullable(),
  chars: z.int(), entryCount: z.int(), notes: z.array(z.string()),
});
export type MarketSource = z.infer<typeof MarketSource>;
export const MarketSourceDetail = MarketSource.extend({ text: z.string(), entries: z.array(MarketEntry) });

export const MarketChart = z.strictObject({
  id: z.string(), platform: z.string(), name: z.string(), url: z.string(), note: z.string(),
  variants: z.array(z.strictObject({ id: z.string(), label: z.string() })).nullable(),
  fetched: z.array(z.strictObject({ variant: z.string().nullable(), sourceId: z.string(), at: z.string() })),
});

export const MarketCheck = z.strictObject({ code: z.string(), level: z.enum(["block", "warn"]), message: z.string(), target: z.string().nullable() });
export type MarketCheck = z.infer<typeof MarketCheck>;

export const MarketFindings = z.strictObject({
  evidence: z.array(z.strictObject({ id: z.string(), source: z.string(), quote: z.string(), window: z.string().nullable() })),
  interpretations: z.array(z.strictObject({ id: z.string(), cites: z.array(z.string()), claim: z.string(), confidence: z.enum(["low", "mid", "high"]), alternative: z.string() })),
  recommendations: z.array(z.strictObject({ id: z.string(), cites: z.array(z.string()), direction: z.string(), mechanism: z.string(), counterSignal: z.string(), saturationRisk: z.string(), avoid: z.array(z.string()) })),
  gaps: z.array(z.string()),
  questions: z.array(z.string()),
  cards: z.strictObject({ positioning: z.string(), tropes: z.string(), structure: z.string(), style: z.string() }),
});
export type MarketFindings = z.infer<typeof MarketFindings>;

export const MarketReportSummary = z.strictObject({
  id: z.string(), createdAt: z.string(), scope: MarketScope, bookId: z.string().nullable(), brief: z.string(),
  sourceIds: z.array(z.string()), evidenceBased: z.boolean(), backend: z.string(), tokens: z.int(), costCny: z.number(),
  blocks: z.int(), warnings: z.int(),
});
export const MarketReport = MarketReportSummary.extend({
  findings: MarketFindings, checks: z.array(MarketCheck), sources: z.array(MarketSource), contentHash: z.string(),
  applied: z.array(z.strictObject({ bookId: z.string(), proposalId: z.string(), at: z.string() })),
});
export type MarketReport = z.infer<typeof MarketReport>;

const reportId = z.string().min(1).max(80);
const url = z.url({ protocol: /^https?$/ }).max(2000);

export const marketMethods = {
  "market.sources.list": method("read", z.strictObject({}), z.array(MarketSource), { refreshOn: ["market"] }),
  "market.sources.get": method("read", z.strictObject({ id: z.string() }), MarketSourceDetail, { refreshOn: ["market"] }),
  "market.sources.paste": method("reversible", z.strictObject({
    title: z.string().trim().min(1).max(120), text: z.string().trim().min(20).max(30_000), origin: MarketOrigin,
    platform: z.string().trim().max(40).nullable(), url: url.nullable(),
  }), MarketSource),
  "market.sources.fetch": method("external", z.strictObject({ url, origin: MarketOrigin }), MarketSource, { async: true }),
  "market.sources.hide": method("reversible", z.strictObject({ id: z.string() }), z.strictObject({ hidden: z.literal(true) })),
  "market.charts.list": method("read", z.strictObject({}), z.array(MarketChart), { refreshOn: ["market"] }),
  "market.charts.refresh": method("external", z.strictObject({ id: z.string(), variant: z.string().nullable() }), z.strictObject({ source: MarketSource, cached: z.boolean() }), { async: true }),
  "market.analyze": method("external", z.strictObject({
    scope: MarketScope, bookId: bookId.nullable(), brief: z.string().trim().min(4).max(2000), sourceIds: z.array(z.string()).max(12),
  }), MarketReport, { async: true }),
  "market.reports.list": method("read", z.strictObject({}), z.array(MarketReportSummary), { refreshOn: ["market"] }),
  "market.reports.get": method("read", z.strictObject({ id: reportId }), MarketReport, { refreshOn: ["market", "proposals"] }),
  "market.apply": method("reversible", z.strictObject({ reportId, bookId, cards: BookCards }), ProposalSummary),
} as const;

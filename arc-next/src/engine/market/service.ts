import { BACKENDS, BookCards, CARD_IDS, type ApiProvider, type Body, type Change, type Settings, type StageChoice } from "../../shared/domain.ts";
import type { ChangeEvent, Input, MarketCheck, MarketReport, Output } from "../../shared/ipc.ts";
import { ArcError } from "../errors.ts";
import { missingKey } from "../models/api.ts";
import { ModelError } from "../models/errors.ts";
import { usageTotal } from "../models/ledger.ts";
import { submitJson } from "../models/submit.ts";
import type { Backend, ModelCall } from "../models/types.ts";
import type { Queries } from "../queries.ts";
import type { SkillPack } from "../skills/packs.ts";
import type { Store } from "../store.ts";
import { MARKET_ROLE, marketPrompt, ModelFindings, sourceBody, type PromptSource } from "./analyze.ts";
import { CHARTS, chartById } from "./charts.ts";
import { marketChecks, retryable, structureProblems, type CheckSource } from "./checks.ts";
import { fetchPublicPage, type Fetch } from "./page.ts";
import type { MarketStore, StoredSource } from "./store.ts";

const SOURCE_BUDGET = 24_000;
const TIER_LABEL = { user_pasted: "作者粘贴", user_url: "作者给的链接", observed: "公开榜单" } as const;
const ORIGIN_LABEL = { first_party: "平台页面", third_party: "第三方整理", report: "行业报告" } as const;
const CARD_TITLES: Record<keyof BookCards, string> = { positioning: "市场定位与卖点", tropes: "套路", structure: "作者结构卡", style: "文风卡" };

export interface MarketOptions {
  market: MarketStore; store: Store; reads: Queries; skill: () => SkillPack; fetch: Fetch;
  backend: (choice: StageChoice, settings: Settings) => Backend; hasKey: (provider: ApiProvider) => boolean; emit: (event: ChangeEvent) => void;
}

export class MarketService {
  private readonly o: MarketOptions;
  private analyzing = false;
  private readonly refreshing = new Set<string>();
  constructor(options: MarketOptions) { this.o = options; }

  sources() { return this.o.market.sources(); }
  source(id: string) { return this.o.market.sourceDetail(id); }
  hide(id: string) { this.o.market.hide(id); return { hidden: true as const }; }
  reports() { return this.o.market.reports(); }
  report(id: string) { return this.o.market.report(id); }

  paste(i: Input<"market.sources.paste">) {
    return this.o.market.addSource({ tier: "user_pasted", origin: i.origin, platform: i.platform?.trim() || null, chart: null, title: i.title.trim(), url: i.url ?? null, windowEnd: null, text: i.text.trim(), entries: [], notes: [] });
  }

  async fetchUrl(i: Input<"market.sources.fetch">) {
    const page = await fetchPublicPage(this.o.fetch, i.url);
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(page.html)?.[1]?.replace(/\s+/g, " ").trim().slice(0, 120) || new URL(page.url).hostname;
    return this.o.market.addSource({ tier: "user_url", origin: i.origin, platform: new URL(page.url).hostname, chart: null, title, url: page.url, windowEnd: null, text: page.text, entries: [], notes: page.notes });
  }

  charts(): Output<"market.charts.list"> {
    const latest = this.o.market.latestPerChart();
    return CHARTS.map((c) => ({
      id: c.id, platform: c.platform, name: c.name, url: c.url, note: c.note, variants: c.variants?.map(({ id, label }) => ({ id, label })) ?? null,
      fetched: latest.filter((l) => l.chart === c.id || l.chart.startsWith(`${c.id}:`)).map((l) => ({ variant: l.chart.includes(":") ? l.chart.slice(l.chart.indexOf(":") + 1) : null, sourceId: l.id, at: l.at })),
    }));
  }

  async refreshChart(id: string, variantId: string | null): Promise<Output<"market.charts.refresh">> {
    const { chart, variant, key, url, label } = chartById(id, variantId);
    const today = this.o.market.fetchedTodayForChart(key);
    if (today) return { source: today, cached: true };
    if (this.refreshing.has(key)) throw new ArcError("CONFLICT", "这个榜单正在读取，请稍等");
    this.refreshing.add(key);
    try {
      const page = await fetchPublicPage(this.o.fetch, url);
      const parsed = chart.parse(page.html, variant);
      if (!parsed.entries.length) throw new ArcError("CONFLICT", `没能从${chart.platform}「${label}」页面里读出榜单，可能是网站改版了。可以在浏览器里打开后复制页面文字粘贴进来`, { needsPaste: true, reason: "parse_failed" });
      const source = this.o.market.addSource({
        tier: "observed", origin: "first_party", platform: chart.platform, chart: key, title: `${chart.platform}·${label}`, url: page.url,
        windowEnd: parsed.windowEnd, text: parsed.text, entries: parsed.entries, notes: [...page.notes.filter((n) => !(n.includes("特殊字体") && parsed.notes.some((x) => x.includes("特殊字体")))), ...parsed.notes],
      });
      return { source, cached: false };
    } finally { this.refreshing.delete(key); }
  }

  async analyze(i: Input<"market.analyze">): Promise<MarketReport> {
    const { reads } = this.o, settings = reads.settings(), choice = settings.market, { provider } = BACKENDS[choice.backend];
    if (i.scope === "book" && !i.bookId) throw new ArcError("INVALID", "请选择要分析的作品");
    if (i.bookId) reads.requireBook(i.bookId);
    if (provider && !this.o.hasKey(provider)) throw new ArcError("INVALID", missingKey([provider]), { missingKeys: [provider] });
    const ids = [...new Set(i.sourceIds)], stored = ids.map((id) => this.o.market.sourceDetail(id));
    if (this.analyzing) throw new ArcError("CONFLICT", "已经有一次分析在进行，请等它结束");
    this.analyzing = true;
    try {
      const per = stored.length ? Math.floor(SOURCE_BUDGET / stored.length) : 0;
      const keyed = stored.map((s, n) => ({ key: `S${n + 1}`, source: s }));
      const prompts: PromptSource[] = keyed.map(({ key, source }) => ({ key, label: label(source), body: sourceBody(source.text, source.entries, per) }));
      const checkSources: CheckSource[] = keyed.map(({ key, source }, n) => ({ key, text: prompts[n]!.body, titles: source.entries.map((e) => e.title), windowEnd: source.windowEnd, fetchedAt: source.fetchedAt }));
      const book = i.scope === "book" && i.bookId ? bookBrief(reads, i.bookId) : null;
      const skill = this.o.skill(), backend = this.o.backend(choice, settings), spend = { tokens: 0, costMicro: 0 };
      const call: ModelCall = async (request) => {
        try {
          const reply = await backend.call(request);
          spend.tokens += usageTotal(reply.usage); spend.costMicro += reply.costMicro ?? 0;
          return reply;
        } catch (error) {
          if (error instanceof ModelError) { spend.tokens += error.charged; spend.costMicro += error.costMicro; }
          throw error;
        }
      };
      const keys = new Set(keyed.map((k) => k.key));
      let final: MarketCheck[] = [];
      const { value } = await submitJson(call, {
        purpose: "market", system: `${MARKET_ROLE}\n\n${skill.text}`, maxOutputTokens: 6000,
        prompt: marketPrompt(i.scope, i.brief, prompts, book),
      }, {
        schema: ModelFindings, mode: "schema",
        check: (v, attempt) => {
          const structural = structureProblems(v, keys);
          if (structural.length) return structural;
          final = marketChecks(v, checkSources);
          return attempt === 1 ? retryable(final) : [];
        },
      });
      return this.o.market.addReport({ scope: i.scope, bookId: i.scope === "book" ? i.bookId : null, brief: i.brief, sourceIds: ids, findings: value, checks: final, backend: choice.backend, tokens: spend.tokens, costMicro: spend.costMicro });
    } finally { this.analyzing = false; }
  }

  apply(i: Input<"market.apply">): Output<"market.apply"> {
    const { store, market } = this.o, report = market.report(i.reportId), cards = BookCards.parse(i.cards);
    const { current, versions } = store.entityMap(i.bookId);
    const changes: Change[] = (Object.keys(CARD_TITLES) as Array<keyof BookCards>).flatMap((k) => {
      const text = cards[k]?.trim(), id = CARD_IDS[k], key = `setting/${id}`;
      if (!text || (current.get(key)?.body as Body<"setting"> | undefined)?.body === text) return [];
      return [{ kind: "setting", id, expectVersion: versions.get(key) ?? 0, body: { title: CARD_TITLES[k], body: text, keywords: [] } }];
    });
    if (!changes.length) throw new ArcError("INVALID", "卡片和这本书现在的一样，没有要更新的");
    return store.createProposal(i.bookId, { title: `按市场雷达更新卡片（${report.createdAt.slice(0, 10)}）`, changes, chapter: null }, "author", (proposalId) => market.link(report.id, proposalId, i.bookId));
  }
}

function label(s: StoredSource): string {
  const parts = [s.title, TIER_LABEL[s.tier], ORIGIN_LABEL[s.origin], s.url ? `来源 ${s.url}` : null, `收录于 ${s.fetchedAt.slice(0, 10)}`, s.windowEnd ? `统计截至 ${s.windowEnd}` : null];
  return `${parts.filter(Boolean).join("；")}${s.notes.length ? `（${s.notes.join("；")}）` : ""}`;
}

function bookBrief(reads: Queries, bookId: string): string {
  const { current } = reads.entityMap(bookId);
  const pick = (id: string) => current.get(`setting/${id}`)?.body as Body<"setting"> | undefined;
  const parts = ["brief", ...Object.values(CARD_IDS)].map((id) => { const b = pick(id); return b ? `【${b.title}】\n${b.body.slice(0, 800)}` : null; }).filter(Boolean);
  return parts.length ? parts.join("\n\n") : "（这本书还没有纲领和卡片）";
}

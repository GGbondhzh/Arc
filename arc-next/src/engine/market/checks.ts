import type { MarketCheck, MarketFindings } from "../../shared/ipc.ts";

export interface CheckSource { key: string; text: string; titles: string[]; windowEnd: string | null; fetchedAt: string }

export const STALE_DAYS = 14;
const NUMBER = /(?:第\s*[\d一二三四五六七八九十百]+\s*名|\d[\d,.]*\s*(?:万|亿|%|％|名|位|票|人|次|千字|字)|[一二两三四五六七八九十百千]+\s*(?:万|亿)(?:字|人|票|在读)?)/g;
const squash = (text: string) => text.replace(/[\s,，、|｜·:：“”"'‘’《》()（）]/g, "");
const numberKey = (n: string) => squash(n).replace(/％/g, "%");

export const marketNumbers = (text: string) => [...new Set((text.match(NUMBER) ?? []).map(numberKey))];

const check = (code: string, level: MarketCheck["level"], message: string, target: string | null = null): MarketCheck => ({ code, level, message, target });

const recommendationText = (r: MarketFindings["recommendations"][number]) => [r.direction, r.mechanism, r.counterSignal, r.saturationRisk].join("\n");
const cardsText = (f: MarketFindings) => Object.values(f.cards).join("\n");

export function structureProblems(f: MarketFindings, sourceKeys: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const unique = (what: string, ids: string[]) => ids.filter((id, i) => ids.indexOf(id) !== i).forEach((id) => problems.push(`${what} id 重复：${id}`));
  unique("evidence", f.evidence.map((e) => e.id));
  unique("interpretations", f.interpretations.map((i) => i.id));
  unique("recommendations", f.recommendations.map((r) => r.id));
  const evidence = new Set(f.evidence.map((e) => e.id)), interpretations = new Set(f.interpretations.map((i) => i.id));
  for (const e of f.evidence) if (!sourceKeys.has(e.source)) problems.push(`证据 ${e.id} 引用的资料 ${e.source} 不存在`);
  for (const i of f.interpretations) {
    if (!i.cites.length) problems.push(`解读 ${i.id} 没有引用任何证据`);
    for (const c of i.cites) if (!evidence.has(c)) problems.push(`解读 ${i.id} 引用的证据 ${c} 不存在`);
  }
  for (const r of f.recommendations) {
    if (!r.cites.length && f.interpretations.length) problems.push(`建议 ${r.id} 没有引用任何解读`);
    for (const c of r.cites) if (!interpretations.has(c)) problems.push(`建议 ${r.id} 引用的解读 ${c} 不存在`);
  }
  return problems;
}

export function marketChecks(f: MarketFindings, sources: readonly CheckSource[], now = new Date()): MarketCheck[] {
  const out: MarketCheck[] = [], byKey = new Map(sources.map((s) => [s.key, s]));
  const evidence = new Map(f.evidence.map((e) => [e.id, e]));

  if (!sources.length) {
    const texts = [...f.evidence.map((e) => e.quote), ...f.interpretations.map((i) => `${i.claim}\n${i.alternative}`), ...f.recommendations.map(recommendationText), cardsText(f)];
    const found = [...new Set(texts.flatMap(marketNumbers))];
    if (found.length) out.push(check("L0_HAS_NUMBER", "block", `没有给资料却写了市场数字：${found.slice(0, 5).join("、")}`));
    if (f.evidence.length) out.push(check("L0_HAS_EVIDENCE", "block", "没有给资料却列了证据"));
  }

  for (const e of f.evidence) {
    const source = byKey.get(e.source);
    if (source && !squash(source.text).includes(squash(e.quote))) out.push(check("EVIDENCE_NOT_FOUND", "block", `证据 ${e.id} 在资料 ${e.source} 里找不到原文：“${e.quote.slice(0, 40)}”`, e.id));
  }

  for (const i of f.interpretations) {
    const pool = numberPool(i.cites.map((c) => evidence.get(c)?.quote ?? ""));
    const loose = marketNumbers(`${i.claim}\n${i.alternative}`).filter((n) => !pool.has(n));
    if (loose.length) out.push(check("NUMBER_UNGROUNDED", "block", `解读 ${i.id} 里的数字在它引用的证据中找不到：${loose.join("、")}`, i.id));
    const from = new Set(i.cites.map((c) => evidence.get(c)?.source).filter(Boolean));
    if (sources.length && from.size === 1) out.push(check("SINGLE_SOURCE_MARKET_CLAIM", "warn", `解读 ${i.id} 只有一份资料支撑，只能当作单一来源的信号`, i.id));
  }

  for (const r of f.recommendations) {
    const pool = numberPool(r.cites.flatMap((c) => f.interpretations.find((i) => i.id === c)?.cites.map((e) => evidence.get(e)?.quote ?? "") ?? []));
    const loose = marketNumbers(recommendationText(r)).filter((n) => !pool.has(n));
    if (loose.length) out.push(check("NUMBER_UNGROUNDED", "block", `建议 ${r.id} 里的数字在它依据的证据中找不到：${loose.join("、")}`, r.id));
    if (!r.counterSignal.trim()) out.push(check("NO_COUNTER_SIGNAL", "block", `建议 ${r.id} 没有写反信号`, r.id));
  }
  const cardNumbers = marketNumbers(cardsText(f)).filter((n) => !numberPool(f.evidence.map((e) => e.quote)).has(n));
  if (cardNumbers.length) out.push(check("NUMBER_UNGROUNDED", "block", `建议卡片里的数字在证据中找不到：${cardNumbers.join("、")}`, "cards"));

  if (f.recommendations.length < 2) out.push(check("ONE_DIRECTION", "block", "只给了一个方向，至少要给两个不同的方向"));
  if (!f.gaps.some((g) => g.trim())) out.push(check("SURVIVORSHIP_GAP", "block", "没有写“看不到的东西”：榜单只展示上榜的书，看不到落榜的分母"));

  const titles = [...new Set(sources.flatMap((s) => s.titles).map((t) => t.trim()).filter((t) => [...t].length >= 3))];
  const leakIn = (text: string) => titles.filter((t) => text.includes(t));
  for (const r of f.recommendations) { const hit = leakIn(recommendationText(r)); if (hit.length) out.push(check("TITLE_LEAK", "warn", `建议 ${r.id} 里出现了别人的书名：${hit.slice(0, 3).join("、")}`, r.id)); }
  for (const [k, v] of Object.entries(f.cards)) { const hit = leakIn(v); if (hit.length) out.push(check("TITLE_LEAK", "warn", `建议卡片里出现了别人的书名：${hit.slice(0, 3).join("、")}`, `cards.${k}`)); }

  for (const s of sources) {
    const at = Date.parse(s.windowEnd && /^\d{4}-\d{2}-\d{2}/.test(s.windowEnd) ? s.windowEnd : s.fetchedAt);
    if (Number.isFinite(at) && now.getTime() - at > STALE_DAYS * 86_400_000) out.push(check("STALE_EVIDENCE", "warn", `资料 ${s.key} 已超过 ${STALE_DAYS} 天，可能过时了`, s.key));
  }
  return out;
}

function numberPool(texts: readonly string[]): Set<string> {
  const pool = new Set<string>();
  for (const t of texts) for (const n of marketNumbers(t)) pool.add(n);
  return pool;
}

export const retryable = (checks: readonly MarketCheck[]) => checks.filter((c) => c.level === "block").map((c) => c.message);

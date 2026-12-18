import { useEffect, useMemo, useState } from "react";
import { BACKENDS, type BookCards, type Settings } from "../../shared/domain.ts";
import type { ArcFailure, MarketOrigin, MarketReport, MarketSource } from "../../shared/ipc.ts";
import { call } from "../lib/bridge.ts";
import { formatArcError, formatSpend } from "../lib/format.ts";
import type { Book } from "../lib/types.ts";
import { useArcQuery } from "../lib/use-arc.ts";

interface MarketPanelProps {
  activeBook: Book | null;
  settings: Settings | null;
  onNewBookFromCards: (premise: string, cards: BookCards) => void;
  onReviewProposal: (bookId: string, proposalId: string) => void;
}

const ORIGINS: Array<{ id: MarketOrigin; label: string }> = [
  { id: "first_party", label: "平台页面" },
  { id: "third_party", label: "第三方整理" },
  { id: "report", label: "行业报告" },
];
const TIER_LABEL: Record<MarketSource["tier"], string> = { user_pasted: "粘贴", user_url: "链接", observed: "公开榜单" };
type MarketCard = keyof MarketReport["findings"]["cards"];
const CARD_FIELDS: Array<{ key: MarketCard; label: string; layer: string }> = [
  { key: "positioning", label: "市场定位与卖点", layer: "用于大纲和分卷" },
  { key: "tropes", label: "套路", layer: "用于大纲和分卷" },
  { key: "structure", label: "结构方法", layer: "用于大纲和分卷" },
  { key: "style", label: "文风", layer: "用于每章正文" },
];
const CONFIDENCE = { low: "把握小", mid: "有一定把握", high: "把握较大" } as const;
const day = (iso: string) => iso.slice(0, 10);
const input = "w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-2 text-sm outline-none focus:border-[var(--arc-focus)]";
const pill = "shrink-0 whitespace-nowrap rounded-full border border-[var(--arc-border-strong)] px-3 py-1 text-xs font-medium transition hover:bg-[var(--arc-accent-soft)] disabled:opacity-45";

function Problem({ error }: { error: ArcFailure | null }) {
  if (!error) return null;
  const f = formatArcError(error), paste = error.details?.["needsPaste"] === true;
  return (
    <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:text-amber-100">
      {f.detail}
      {paste && <span className="block opacity-80">可以在下面“粘贴资料”里直接贴进来。</span>}
    </p>
  );
}

export function MarketPanel({ activeBook, settings, onNewBookFromCards, onReviewProposal }: MarketPanelProps) {
  const sources = useArcQuery("market.sources.list", {});
  const charts = useArcQuery("market.charts.list", {});
  const reports = useArcQuery("market.reports.list", {});

  const [scope, setScope] = useState<"topic" | "book">("topic");
  const [brief, setBrief] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<ArcFailure | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [pasteOrigin, setPasteOrigin] = useState<MarketOrigin>("first_party");
  const [url, setUrl] = useState("");
  const [urlOrigin, setUrlOrigin] = useState<MarketOrigin>("first_party");

  const [variants, setVariants] = useState<Record<string, string>>({});
  const [reportId, setReportId] = useState<string | null>(null);
  const report = useArcQuery("market.reports.get", reportId ? { id: reportId } : null);

  useEffect(() => { if (!activeBook) setScope("topic"); }, [activeBook]);
  useEffect(() => { if (!reportId && reports.data?.[0]) setReportId(reports.data[0].id); }, [reportId, reports.data]);

  const model = settings ? BACKENDS[settings.market.backend] : null;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 12 ? p : [...p, id]));

  async function run<T>(what: string, action: () => Promise<{ ok: true; value: T } | { ok: false; error: ArcFailure }>): Promise<T | null> {
    setBusy(what); setError(null);
    try {
      const r = await action();
      if (!r.ok) { setError(r.error); return null; }
      return r.value;
    } finally { setBusy(null); }
  }

  async function refreshChart(id: string, variant: string | null) {
    const r = await run(`chart:${id}`, () => call("market.charts.refresh", { id, variant }));
    if (r) setPicked((p) => (p.includes(r.source.id) ? p : [...p, r.source.id]));
  }
  async function paste(e: React.FormEvent) {
    e.preventDefault();
    const r = await run("paste", () => call("market.sources.paste", { title: pasteTitle.trim(), text: pasteText.trim(), origin: pasteOrigin, platform: null, url: null }));
    if (r) { setPasteTitle(""); setPasteText(""); setPicked((p) => [...p, r.id]); }
  }
  async function fetchUrl(e: React.FormEvent) {
    e.preventDefault();
    const r = await run("fetch", () => call("market.sources.fetch", { url: url.trim(), origin: urlOrigin }));
    if (r) { setUrl(""); setPicked((p) => [...p, r.id]); }
  }
  async function analyze() {
    const r = await run("analyze", () => call("market.analyze", { scope, bookId: scope === "book" ? activeBook?.id ?? null : null, brief: brief.trim(), sourceIds: picked }));
    if (r) setReportId(r.id);
  }

  const canAnalyze = brief.trim().length >= 4 && busy === null && (scope === "topic" || !!activeBook);
  const listed = sources.data ?? [];

  return (
    <section aria-label="市场雷达" className="space-y-4">
      <div className="arc-surface-card p-5">
        <h2 className="text-2xl font-semibold tracking-tight">市场雷达</h2>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed opacity-75">
          看看读者现在在读什么，再决定往哪个方向写。Arc 会把看到的事实、推断和建议分开写，每个数字都要能在资料里找到；它不预测爆款，也不会自己改你的书。
        </p>
      </div>

      <Problem error={error} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="space-y-4">
          <div className="arc-surface-card space-y-3 p-5">
            <h3 className="text-sm font-semibold">你想了解什么</h3>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="分析目的">
              <button type="button" role="radio" aria-checked={scope === "topic"} onClick={() => setScope("topic")} className={scope === "topic" ? "arc-glass-pill-active rounded-full px-3 py-1 text-xs font-semibold" : pill}>还没定写什么</button>
              <button type="button" role="radio" aria-checked={scope === "book"} disabled={!activeBook} onClick={() => setScope("book")} className={scope === "book" ? "arc-glass-pill-active rounded-full px-3 py-1 text-xs font-semibold" : pill}>
                {activeBook ? `为《${activeBook.title}》找方向` : "为已有作品找方向"}
              </button>
            </div>
            <textarea rows={3} maxLength={2000} value={brief} onChange={(e) => setBrief(e.target.value)} aria-label="想了解的问题" className={input}
              placeholder="例如：想写男频悬疑，番茄和七猫上现在什么样的开局更受欢迎？" />
          </div>

          <div className="arc-surface-card space-y-3 p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">参考资料</h3>
              <span className="text-xs opacity-65">已选 {picked.length} 份{picked.length === 0 ? "：不选也可以，这时只给思路，不写任何市场数字" : ""}</span>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium opacity-75">公开榜单（每个榜单每天最多读一次，只读公开页面）</p>
              {(charts.data ?? []).length === 0 && <p className="text-xs opacity-60">暂时没有可以直接读取的榜单。</p>}
              <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {(charts.data ?? []).map((c) => {
                  const variant = c.variants ? variants[c.id] ?? c.variants[0]?.id ?? null : null;
                  const last = c.fetched.filter((f) => f.variant === variant).map((f) => f.at).sort().at(-1) ?? null;
                  const today = last !== null && day(last) === day(new Date().toISOString());
                  return (
                    <li key={c.id} className="rounded-xl border border-[var(--arc-border)] p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{c.platform} · {c.name}</p>
                          <p className="mt-0.5 text-[11px] leading-relaxed opacity-65">{c.note}</p>
                        </div>
                        <button type="button" className={pill} disabled={busy !== null} onClick={() => void refreshChart(c.id, variant)}>
                          {busy === `chart:${c.id}` ? "读取中…" : today ? "选用今天的" : "读取"}
                        </button>
                      </div>
                      {c.variants && (
                        <select value={variant ?? ""} onChange={(e) => setVariants((v) => ({ ...v, [c.id]: e.target.value }))} aria-label={`${c.platform}${c.name}分类`} className="mt-2 w-full rounded-lg border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-2 py-1 text-xs">
                          {c.variants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                        </select>
                      )}
                      {last && <p className="mt-1 text-[11px] opacity-55">上次读取 {day(last)}</p>}
                    </li>
                  );
                })}
              </ul>
            </div>

            <details className="rounded-xl border border-[var(--arc-border)] p-3">
              <summary className="cursor-pointer text-xs font-medium">粘贴资料</summary>
              <form onSubmit={paste} className="mt-3 space-y-2">
                <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_10rem]">
                  <input value={pasteTitle} onChange={(e) => setPasteTitle(e.target.value)} maxLength={120} placeholder="资料名称，例如：起点悬疑月票榜 12 月" aria-label="资料名称" className={input} />
                  <select value={pasteOrigin} onChange={(e) => setPasteOrigin(e.target.value as MarketOrigin)} aria-label="资料来源" className={input}>
                    {ORIGINS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </div>
                <textarea rows={5} maxLength={30000} value={pasteText} onChange={(e) => setPasteText(e.target.value)} aria-label="资料内容" className={input}
                  placeholder="从浏览器里复制榜单、对标作品简介或报告片段，粘贴到这里。需要登录才能看的页面也可以这样带进来。" />
                <div className="flex justify-end">
                  <button type="submit" className={pill} disabled={busy !== null || !pasteTitle.trim() || pasteText.trim().length < 20}>{busy === "paste" ? "保存中…" : "保存并选用"}</button>
                </div>
              </form>
            </details>

            <details className="rounded-xl border border-[var(--arc-border)] p-3">
              <summary className="cursor-pointer text-xs font-medium">打开一个公开链接</summary>
              <form onSubmit={fetchUrl} className="mt-3 space-y-2">
                <p className="text-[11px] leading-relaxed opacity-65">Arc 只打开这一页、只打开一次；网站不允许程序读取、需要验证或登录时会停下，请改用粘贴。</p>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_10rem_auto]">
                  <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" aria-label="链接" className={input} />
                  <select value={urlOrigin} onChange={(e) => setUrlOrigin(e.target.value as MarketOrigin)} aria-label="链接来源" className={input}>
                    {ORIGINS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                  <button type="submit" className={pill} disabled={busy !== null || !/^https?:\/\/\S+\.\S+/.test(url.trim())}>{busy === "fetch" ? "打开中…" : "打开"}</button>
                </div>
              </form>
            </details>

            {listed.length > 0 && (
              <ul className="divide-y divide-[var(--arc-border)] rounded-xl border border-[var(--arc-border)]">
                {listed.map((s) => (
                  <li key={s.id} className="flex items-start gap-3 px-3 py-2.5">
                    <input type="checkbox" checked={picked.includes(s.id)} onChange={() => toggle(s.id)} aria-label={`选用 ${s.title}`} className="mt-1" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{s.title}</p>
                      <p className="text-[11px] opacity-60">
                        {TIER_LABEL[s.tier]} · {day(s.fetchedAt)}{s.windowEnd ? ` · 统计截至 ${s.windowEnd}` : ""} · {s.entryCount ? `${s.entryCount} 本书` : `${s.chars.toLocaleString()} 字`}
                      </p>
                      {s.notes.map((n) => <p key={n} className="text-[11px] text-amber-700 dark:text-amber-300">{n}</p>)}
                    </div>
                    <button type="button" className="text-[11px] opacity-60 hover:opacity-100" onClick={() => { void call("market.sources.hide", { id: s.id }); setPicked((p) => p.filter((x) => x !== s.id)); }}>移除</button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <p className="text-xs opacity-65">
              {model ? `用 ${model.label} 分析，${model.billing === "api" ? "一次大约 ¥0.03–0.05" : "一次大约 1–2 万套餐 token"}。可以在设置里换模型。` : ""}
            </p>
            <button type="button" onClick={() => void analyze()} disabled={!canAnalyze} className="arc-glass-pill-active rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-45">
              {busy === "analyze" ? "分析中，大约一分钟…" : "开始分析"}
            </button>
          </div>
        </div>

        <aside className="arc-surface-card h-fit space-y-2 p-4">
          <h3 className="text-sm font-semibold">以前的报告</h3>
          {(reports.data ?? []).length === 0 && <p className="text-xs opacity-60">还没有报告。</p>}
          <ul className="space-y-1">
            {(reports.data ?? []).map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setReportId(r.id)} className={`w-full rounded-xl px-3 py-2 text-left text-xs ${r.id === reportId ? "bg-[var(--arc-accent-soft)]" : "hover:bg-[var(--arc-accent-soft)]"}`}>
                  <span className="line-clamp-2 font-medium">{r.brief}</span>
                  <span className="mt-0.5 block opacity-60">{day(r.createdAt)} · {r.evidenceBased ? `${r.sourceIds.length} 份资料` : "只给思路"} · {formatSpend(r.tokens, r.costCny)}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>

      {report.data && <ReportView key={report.data.id} report={report.data} activeBook={activeBook} onNewBookFromCards={onNewBookFromCards} onReviewProposal={onReviewProposal} />}
    </section>
  );
}

function ReportView({ report, activeBook, onNewBookFromCards, onReviewProposal }: { report: MarketReport } & Pick<MarketPanelProps, "activeBook" | "onNewBookFromCards" | "onReviewProposal">) {
  const f = report.findings;
  const [cards, setCards] = useState<Record<MarketCard, string>>({ ...f.cards });
  const [error, setError] = useState<ArcFailure | null>(null);
  const [applying, setApplying] = useState(false);
  const sourceName = useMemo(() => new Map(report.sources.map((s, i) => [`S${i + 1}`, s.title])), [report.sources]);
  const flagged = (target: string) => report.checks.filter((c) => c.target === target);
  const blocks = report.checks.filter((c) => c.level === "block");
  const general = report.checks.filter((c) => c.target === null || c.target.startsWith("S"));

  async function apply() {
    if (!activeBook) return;
    setApplying(true); setError(null);
    try {
      const r = await call("market.apply", { reportId: report.id, bookId: activeBook.id, cards });
      if (r.ok) onReviewProposal(activeBook.id, r.value.id); else setError(r.error);
    } finally { setApplying(false); }
  }

  return (
    <article aria-label="分析报告" className="arc-surface-card space-y-5 p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs opacity-60">{day(report.createdAt)} · {report.evidenceBased ? `依据 ${report.sources.length} 份资料` : "没有资料，只给思路"} · 花费 {formatSpend(report.tokens, report.costCny)}</p>
          <h3 className="mt-1 text-lg font-semibold tracking-tight">{report.brief}</h3>
        </div>
        {blocks.length > 0 && <span className="rounded-full border border-amber-500/45 bg-amber-500/12 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200">有 {blocks.length} 处没通过核对，已标出</span>}
      </header>

      {general.length > 0 && (
        <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-200">
          {general.map((c, i) => <li key={i}>· {c.message.replace(/资料 (S\d+)/g, (_, k: string) => `「${sourceName.get(k) ?? k}」`)}</li>)}
        </ul>
      )}

      {f.evidence.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-sm font-semibold">看到的事实</h4>
          <ul className="space-y-1.5 text-sm">
            {f.evidence.map((e) => (
              <li key={e.id} className="rounded-xl bg-[var(--arc-surface-subtle)] px-3 py-2">
                <span className="mr-2 font-mono text-[11px] opacity-55">{e.id}</span>“{e.quote}”
                <span className="ml-2 text-[11px] opacity-60">—— {sourceName.get(e.source) ?? e.source}{e.window ? `，${e.window}` : ""}</span>
                {flagged(e.id).map((c, i) => <p key={i} className="text-[11px] text-amber-700 dark:text-amber-300">{c.message}</p>)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {f.interpretations.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-sm font-semibold">推断</h4>
          <ul className="space-y-1.5 text-sm">
            {f.interpretations.map((i) => (
              <li key={i.id} className="rounded-xl border border-[var(--arc-border)] px-3 py-2">
                <p><span className="mr-2 font-mono text-[11px] opacity-55">{i.id}</span>{i.claim}<span className="ml-2 text-[11px] opacity-60">{CONFIDENCE[i.confidence]} · 依据 {i.cites.join("、")}</span></p>
                <p className="mt-0.5 text-xs opacity-70">另一种解释：{i.alternative}</p>
                {flagged(i.id).map((c, n) => <p key={n} className="text-[11px] text-amber-700 dark:text-amber-300">{c.message}</p>)}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h4 className="text-sm font-semibold">可以考虑的方向</h4>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {f.recommendations.map((r) => (
            <div key={r.id} className="space-y-1.5 rounded-xl border border-[var(--arc-border)] p-3 text-sm">
              <p className="font-medium">{r.direction}</p>
              <p className="text-xs leading-relaxed opacity-80">靠什么抓住读者：{r.mechanism}</p>
              <p className="text-xs leading-relaxed opacity-80">什么情况说明不成立：{r.counterSignal}</p>
              <p className="text-xs leading-relaxed opacity-80">撞车风险：{r.saturationRisk}</p>
              {r.avoid.length > 0 && <p className="text-xs leading-relaxed opacity-80">不要照搬：{r.avoid.join("、")}</p>}
              {flagged(r.id).map((c, n) => <p key={n} className="text-[11px] text-amber-700 dark:text-amber-300">{c.message}</p>)}
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <h4 className="text-sm font-semibold">这些资料看不到的</h4>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs opacity-80">{f.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
        </div>
        {f.questions.length > 0 && (
          <div>
            <h4 className="text-sm font-semibold">想问你的</h4>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs opacity-80">{f.questions.map((q) => <li key={q}>{q}</li>)}</ul>
          </div>
        )}
      </section>

      <section className="space-y-3 border-t border-[var(--arc-border)] pt-4">
        <div>
          <h4 className="text-sm font-semibold">建议卡片</h4>
          <p className="text-xs opacity-65">先按你的想法改，再决定用不用。定位、套路和结构只用来排大纲和分卷，文风用在每章正文。</p>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {CARD_FIELDS.map((c) => (
            <label key={c.key} className="block">
              <span className="text-xs font-medium">{c.label}</span><span className="ml-2 text-[11px] opacity-55">{c.layer}</span>
              <textarea rows={4} maxLength={2000} value={cards[c.key]} onChange={(e) => setCards((x) => ({ ...x, [c.key]: e.target.value }))} aria-label={`建议卡片：${c.label}`} className={`mt-1 ${input}`} />
              {flagged(`cards.${c.key}`).map((x, n) => <p key={n} className="text-[11px] text-amber-700 dark:text-amber-300">{x.message}</p>)}
            </label>
          ))}
        </div>
        <Problem error={error} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {report.applied.length > 0 && <span className="text-xs opacity-60">已用于 {report.applied.length} 次更新</span>}
          <button type="button" className={pill} onClick={() => onNewBookFromCards(report.brief, cards)}>用这些卡片新建作品</button>
          {activeBook && (
            <button type="button" className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-45" disabled={applying} onClick={() => void apply()}>
              {applying ? "生成中…" : `更新《${activeBook.title}》的卡片`}
            </button>
          )}
        </div>
        {activeBook && <p className="text-right text-[11px] opacity-55">更新会先生成一份改动给你确认，确认前不会改动作品。</p>}
      </section>
    </article>
  );
}

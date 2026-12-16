import { useEffect, useMemo, useRef, useState } from "react";
import {
  BACKENDS,
  effortFor,
  type BackendName,
  type Effort,
  type Score,
  type StageChoice,
} from "../../shared/domain.ts";
import {
  JUDGE_ASPECT_LABEL,
  JUDGE_SCORE_LABEL,
  WRITER_LABEL,
  locateQuoteRange,
  type ChapterDetail,
  type ChapterListItem,
  type JudgeSample,
  type JudgeSamplesResponse,
} from "../lib/arc-client.ts";
import { PlusIcon } from "./ArcIcons.tsx";

interface JudgePanelProps {
  data: JudgeSamplesResponse | null;
  chapters: ChapterListItem[];
  loadSampleText: (id: number) => Promise<string | null>;
  loadChapterForSample: (chapterNum: number) => Promise<ChapterDetail | null>;
  onAddSample: (input: { title: string; text: string; writer: JudgeSample["writer"] }) => Promise<boolean>;
  onLabelSample: (id: number, score: Score) => Promise<void>;
  onRunJudge: (choice: StageChoice) => Promise<void>;
}

const BACKEND_LIST = Object.entries(BACKENDS) as Array<[BackendName, (typeof BACKENDS)[BackendName]]>;
const WRITERS: JudgeSample["writer"][] = ["claude", "agy", "deepseek", "gemini", "author", "unknown"];
const SCORES: Score[] = [0, 1, 2];

export function JudgePanel({
  data,
  chapters,
  loadSampleText,
  loadChapterForSample,
  onAddSample,
  onLabelSample,
  onRunJudge,
}: JudgePanelProps) {
  const samples = data?.samples ?? [];
  const calibration = data?.calibration ?? null;

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [sampleText, setSampleText] = useState<string>("");
  const [loadingText, setLoadingText] = useState(false);
  const [activeQuote, setActiveQuote] = useState<string | null>(null);
  const markRef = useRef<HTMLElement | null>(null);

  // Run judge controls (default deepseek-flash / low per author rule)
  const [backend, setBackend] = useState<BackendName>("deepseek-flash");
  const [effort, setEffort] = useState<Effort>("low");
  const [running, setRunning] = useState(false);

  // Add sample form
  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newWriter, setNewWriter] = useState<JudgeSample["writer"]>("claude");
  const [newText, setNewText] = useState("");
  const [adding, setAdding] = useState(false);

  const activeSample = useMemo(() => {
    return samples.find((s) => s.id === selectedId) ?? samples[0] ?? null;
  }, [samples, selectedId]);

  useEffect(() => {
    setActiveQuote(null);
    if (!activeSample) {
      setSampleText("");
      return;
    }
    let cancelled = false;
    setLoadingText(true);
    loadSampleText(activeSample.id)
      .then((text) => {
        if (!cancelled) setSampleText(text ?? "");
      })
      .finally(() => {
        if (!cancelled) setLoadingText(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSample?.id, loadSampleText]);

  useEffect(() => {
    if (activeQuote && markRef.current) {
      markRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeQuote]);

  const quoteRange = useMemo(
    () => (activeQuote ? locateQuoteRange(sampleText, activeQuote) : null),
    [sampleText, activeQuote],
  );

  async function handleImportChapter(chapterNum: number) {
    const detail = await loadChapterForSample(chapterNum);
    if (!detail?.current.text) return;
    setNewTitle(`第 ${detail.current.number} 章：${detail.current.title}`);
    setNewText(detail.current.text);
  }

  async function handleAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim() || newText.trim().length < 200) return;
    setAdding(true);
    try {
      const ok = await onAddSample({
        title: newTitle.trim(),
        text: newText.trim(),
        writer: newWriter,
      });
      if (ok) {
        setNewTitle("");
        setNewText("");
        setShowAdd(false);
      }
    } finally {
      setAdding(false);
    }
  }

  async function handleRunJudgeClick() {
    setRunning(true);
    try {
      await onRunJudge({ backend, effort });
    } finally {
      setRunning(false);
    }
  }

  // Blinding rule: only reveal judge score & issues AFTER author has scored!
  const canRevealJudge = Boolean(activeSample && activeSample.score !== null && activeSample.judged);
  const mustIssues = canRevealJudge
    ? (activeSample!.judged!.issues.filter((i) => i.level === "must"))
    : [];
  const betterIssues = canRevealJudge
    ? (activeSample!.judged!.issues.filter((i) => i.level === "better"))
    : [];

  return (
    <section aria-label="Judge 校准与打分" className="space-y-4">
      <div className="arc-surface-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              Judge 校准 · judge.samples / judge.label / judge.run
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              作者盲评打分、Judge 总分与问题清单校准
            </h2>
            <p className="mt-1 text-sm opacity-75">
              先由你读正文打 0 / 1 / 2 分，打分前绝不展示 Judge 分数和问题清单（避免被带偏）；Judge 不会给同一服务商写的样本打分。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="arc-glass-pill-active inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            添加样本
          </button>
        </div>

        {/* Calibration Status + Run Judge Bar */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {calibration && (
            <div className="arc-surface-subtle space-y-2 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">校准状态</span>
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    calibration.ready
                      ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200"
                      : "border-amber-500/45 bg-amber-500/12 text-amber-800 dark:text-amber-200"
                  }`}
                >
                  {calibration.ready ? "已校准可用" : "未达标 · 仅供参考"}
                </span>
              </div>
              <p className="font-mono text-[11px] opacity-80">
                已标注 {calibration.labelled} · 已比对 {calibration.compared} · 完全一致 {calibration.exact} · 反向分歧(0↔2) {calibration.opposite}
              </p>
              {!calibration.ready && calibration.needed && (
                <p className="text-[11px] text-amber-800 dark:text-amber-200">{calibration.needed}</p>
              )}
            </div>
          )}

          <div className="arc-surface-subtle flex flex-wrap items-end gap-2.5 p-3.5 text-xs">
            <label className="min-w-[10rem] flex-1">
              <span className="text-[11px] font-medium opacity-75">Judge 后端（不评同家）</span>
              <select
                aria-label="Judge 后端"
                value={backend}
                onChange={(e) => {
                  const next = e.target.value as BackendName;
                  setBackend(next);
                  setEffort(effortFor(next, effort));
                }}
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1.5 text-xs"
              >
                {BACKEND_LIST.map(([id, info]) => (
                  <option key={id} value={id}>
                    {info.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="w-24">
              <span className="text-[11px] font-medium opacity-75">档位</span>
              <select
                aria-label="Judge 思考档位"
                value={effort}
                onChange={(e) => setEffort(e.target.value as Effort)}
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1.5 font-mono text-xs"
              >
                {BACKENDS[backend].efforts.map((eff) => (
                  <option key={eff} value={eff}>
                    {eff}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={running}
              onClick={() => void handleRunJudgeClick()}
              className="arc-glass-pill-active rounded-full px-4 py-1.5 text-xs font-semibold disabled:opacity-45"
            >
              {running ? "评分中…" : "运行 Judge 评分"}
            </button>
          </div>
        </div>

        {/* Add Sample Form */}
        {showAdd && (
          <form onSubmit={handleAddSubmit} className="arc-surface-subtle space-y-3 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">添加校准样本（正文 200–20,000 字）</p>
              {chapters.length > 0 && (
                <label className="flex items-center gap-1.5">
                  <span className="opacity-70">从已确认章节带入：</span>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const num = Number(e.target.value);
                      if (num > 0) void handleImportChapter(num);
                    }}
                    className="rounded-lg border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2 py-1 text-xs"
                  >
                    <option value="">选择章节…</option>
                    {chapters.map((ch) => (
                      <option key={ch.number} value={ch.number}>
                        第 {ch.number} 章 {ch.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="block md:col-span-2">
                <span className="opacity-75">样本标题</span>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="例如：《死当》第 1 章（新版）"
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5"
                />
              </label>
              <label className="block">
                <span className="opacity-75">写作来源（writer）</span>
                <select
                  value={newWriter}
                  onChange={(e) => setNewWriter(e.target.value as JudgeSample["writer"])}
                  className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5"
                >
                  {WRITERS.map((w) => (
                    <option key={w} value={w}>
                      {WRITER_LABEL[w]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block">
              <span className="opacity-75">正文（当前 {newText.trim().length} 字，至少 200 字）</span>
              <textarea
                rows={5}
                required
                minLength={200}
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
                placeholder="粘贴章节正文或从上方下拉框直接带入…"
                className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] p-3 leading-6"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-full border border-[var(--arc-border-strong)] px-3.5 py-1.5"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={adding || newText.trim().length < 200}
                className="arc-glass-pill-active rounded-full px-4 py-1.5 font-semibold disabled:opacity-45"
              >
                {adding ? "保存中…" : "保存样本"}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Main Split: Sample List + Reader / Scoring / Judge Issues */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        <div className="arc-surface-card p-3">
          <h3 className="px-2 pb-2 text-xs font-semibold tracking-wide uppercase opacity-60">
            校准样本列表（{samples.length}）
          </h3>
          {samples.length === 0 ? (
            <p className="p-6 text-center text-sm opacity-65">暂无校准样本，点击右上角「添加样本」录入。</p>
          ) : (
            <ul className="space-y-1.5" aria-label="Judge 样本列表">
              {samples.map((s) => {
                const selected = activeSample?.id === s.id;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(s.id)}
                      aria-current={selected ? "true" : undefined}
                      className={`w-full rounded-2xl p-3 text-left text-xs transition ${
                        selected
                          ? "bg-[var(--arc-accent-soft)] ring-1 ring-[var(--arc-border-strong)]"
                          : "hover:bg-[var(--arc-accent-soft)]/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded border border-[var(--arc-border)] px-1.5 py-0.2 text-[10px]">
                          {WRITER_LABEL[s.writer]}
                        </span>
                        <span
                          className={`font-mono text-[10px] font-semibold ${
                            s.score !== null ? "text-emerald-700 dark:text-emerald-300" : "opacity-60"
                          }`}
                        >
                          {s.score !== null ? `作者 ${s.score} 分` : "待打分"}
                        </span>
                      </div>
                      <p className="mt-1.5 font-semibold">{s.title}</p>
                      <p className="mt-0.5 font-mono text-[10px] opacity-60">
                        {s.chars.toLocaleString()} 字
                        {s.score !== null && s.judged ? ` · Judge ${s.judged.score} 分` : ""}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="arc-surface-card space-y-5 p-6">
          {!activeSample ? (
            <p className="py-12 text-center text-sm opacity-65">请选择左侧样本开始盲评打分。</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                <div>
                  <h3 className="text-lg font-semibold">{activeSample.title}</h3>
                  <p className="mt-0.5 text-xs opacity-65">
                    来源：{WRITER_LABEL[activeSample.writer]} · {activeSample.chars.toLocaleString()} 字
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="作者打分">
                  {SCORES.map((sc) => {
                    const active = activeSample.score === sc;
                    return (
                      <button
                        key={sc}
                        type="button"
                        aria-pressed={active}
                        onClick={() => void onLabelSample(activeSample.id, sc)}
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                          active
                            ? "arc-glass-pill-active"
                            : "border border-[var(--arc-border-strong)] hover:bg-[var(--arc-accent-soft)]"
                        }`}
                      >
                        {JUDGE_SCORE_LABEL[sc]}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Article Text with Quote Highlighting */}
              <div className="arc-surface-subtle max-h-96 overflow-y-auto p-4 text-sm leading-8 whitespace-pre-wrap">
                {loadingText ? (
                  <span className="opacity-65">正在加载正文…</span>
                ) : quoteRange ? (
                  <>
                    {sampleText.slice(0, quoteRange.start)}
                    <mark
                      ref={markRef}
                      className="rounded bg-amber-300/70 px-1 py-0.5 text-black dark:bg-amber-400/80"
                    >
                      {sampleText.slice(quoteRange.start, quoteRange.end)}
                    </mark>
                    {sampleText.slice(quoteRange.end)}
                  </>
                ) : (
                  sampleText || "（无正文）"
                )}
              </div>

              {/* Blind Gate: NEVER reveal Judge score or issues before author scores */}
              {activeSample.score === null ? (
                <div className="rounded-2xl border border-amber-500/35 bg-amber-500/8 p-4 text-xs text-amber-900 dark:text-amber-200">
                  请先阅读上方正文并点击 <strong>0 / 1 / 2 分</strong> 给出你的评分；打分后才会显示 Judge 总分与问题清单，避免先入为主。
                </div>
              ) : !activeSample.judged ? (
                <div className="arc-surface-subtle p-4 text-xs opacity-75">
                  你已打分（{JUDGE_SCORE_LABEL[activeSample.score]}）。该样本尚无 Judge 评分记录，可点击上方「运行 Judge 评分」。
                </div>
              ) : (
                <div className="space-y-4 border-t border-[var(--arc-border)] pt-4" aria-label="Judge 评分与问题清单">
                  {/* Judge Total Score */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">
                        Judge 总分：{JUDGE_SCORE_LABEL[activeSample.judged.score]}
                      </span>
                      <span className="font-mono text-xs opacity-65">
                        ({activeSample.judged.backend} · Run #{activeSample.judged.runId})
                      </span>
                      {calibration && !calibration.ready && (
                        <span className="rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                          仅供参考
                        </span>
                      )}
                    </div>
                    <span className="text-xs opacity-70">
                      与作者对比：{activeSample.judged.score === activeSample.score ? "完全一致" : `作者 ${activeSample.score} vs Judge ${activeSample.judged.score}`}
                    </span>
                  </div>

                  {/* Judge Reasons */}
                  {activeSample.judged.reasons.length > 0 && (
                    <div className="space-y-1.5 text-xs">
                      <p className="font-semibold opacity-75">评分理由</p>
                      <ul className="space-y-1.5">
                        {activeSample.judged.reasons.map((r, idx) => (
                          <li key={idx} className="arc-surface-subtle p-3">
                            <p>{r.claim}</p>
                            {r.quote && (
                              <button
                                type="button"
                                onClick={() => setActiveQuote(r.quote)}
                                className="mt-1.5 block border-l-2 border-[var(--arc-focus)] pl-2.5 text-left text-[11px] opacity-85 hover:underline"
                              >
                                原文定位：{r.quote}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Judge Issue Checklist: must & better */}
                  <div className="space-y-3 text-xs">
                    <h4 className="font-semibold">
                      问题清单（必须改 {mustIssues.length} · 可以更好 {betterIssues.length}）
                    </h4>

                    {mustIssues.length > 0 && (
                      <div className="space-y-2">
                        <p className="font-semibold text-rose-700 dark:text-rose-300">
                          必须改（must · {mustIssues.length}）
                        </p>
                        <ul className="space-y-2">
                          {mustIssues.map((iss, idx) => (
                            <li
                              key={`must-${idx}`}
                              className="rounded-xl border border-rose-500/35 bg-rose-500/8 p-3"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-full border border-rose-500/45 bg-rose-500/15 px-2 py-0.2 text-[10px] font-semibold text-rose-800 dark:text-rose-200">
                                  必须改
                                </span>
                                <span className="rounded border border-[var(--arc-border-strong)] px-1.5 py-0.2 text-[10px] font-medium">
                                  {JUDGE_ASPECT_LABEL[iss.aspect]}
                                </span>
                              </div>
                              <p className="mt-1.5 font-medium">{iss.problem}</p>
                              <button
                                type="button"
                                onClick={() => setActiveQuote(iss.quote)}
                                className="mt-1.5 block border-l-2 border-rose-500/60 pl-2.5 text-left text-[11px] opacity-85 hover:underline"
                              >
                                点击定位原文：{iss.quote}
                              </button>
                              <p className="mt-1.5 text-[11px] opacity-85">修改建议：{iss.suggestion}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {betterIssues.length > 0 && (
                      <div className="space-y-2">
                        <p className="font-semibold text-amber-800 dark:text-amber-200">
                          可以更好（better · {betterIssues.length}）
                        </p>
                        <ul className="space-y-2">
                          {betterIssues.map((iss, idx) => (
                            <li
                              key={`better-${idx}`}
                              className="rounded-xl border border-amber-500/30 bg-amber-500/8 p-3"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded-full border border-amber-500/45 bg-amber-500/15 px-2 py-0.2 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                                  可以更好
                                </span>
                                <span className="rounded border border-[var(--arc-border-strong)] px-1.5 py-0.2 text-[10px] font-medium">
                                  {JUDGE_ASPECT_LABEL[iss.aspect]}
                                </span>
                              </div>
                              <p className="mt-1.5 font-medium">{iss.problem}</p>
                              <button
                                type="button"
                                onClick={() => setActiveQuote(iss.quote)}
                                className="mt-1.5 block border-l-2 border-amber-500/60 pl-2.5 text-left text-[11px] opacity-85 hover:underline"
                              >
                                点击定位原文：{iss.quote}
                              </button>
                              <p className="mt-1.5 text-[11px] opacity-85">修改建议：{iss.suggestion}</p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {mustIssues.length === 0 && betterIssues.length === 0 && (
                      <p className="opacity-70">Judge 未列出需要修改的具体问题。</p>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

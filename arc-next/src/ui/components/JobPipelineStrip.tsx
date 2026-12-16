import { useEffect, useState } from "react";
import type { Language } from "../../shared/domain.ts";
import {
  JOB_STATUS_LABEL,
  LANGUAGE_LABEL,
  STEP_NAME_LABEL,
  STEP_STATUS_LABEL,
  formatCny,
  type JobDetail,
  type JobItem,
} from "../lib/arc-client.ts";
import { VerifyIssuesView } from "./VerifyIssuesView.tsx";

interface JobPipelineStripProps {
  jobs: JobItem[];
  selectedJobId: string;
  selectedJobDetail: JobDetail | null;
  loadingJobDetail: boolean;
  hasOpenProposal: boolean;
  defaultLanguage: Language;
  onSelectJob: (jobId: string) => void;
  onStartChapter: (instruction: string, targetChars: number, language?: Language) => Promise<void>;
  onResumeJob: (jobId: string, acknowledgeUnknown?: boolean) => Promise<void>;
  onStopJob: (jobId: string) => Promise<void>;
  onDiscardJob: (jobId: string) => Promise<void>;
  onOpenProposal: (proposalId: string) => void;
  onOpenTrace: (jobId: string) => void;
}

function jobTone(status: JobItem["status"]): string {
  switch (status) {
    case "running":
      return "border-sky-500/40 bg-sky-500/12 text-sky-800 dark:text-sky-200";
    case "ready":
      return "border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200";
    case "interrupted":
      return "border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-200";
    case "failed":
      return "border-rose-500/40 bg-rose-500/12 text-rose-800 dark:text-rose-200";
    case "cancelled":
      return "border-slate-400/40 bg-slate-500/10 text-slate-700 dark:text-slate-300";
  }
}

export function JobPipelineStrip({
  jobs,
  selectedJobId,
  selectedJobDetail,
  loadingJobDetail,
  hasOpenProposal,
  defaultLanguage,
  onSelectJob,
  onStartChapter,
  onResumeJob,
  onStopJob,
  onDiscardJob,
  onOpenProposal,
  onOpenTrace,
}: JobPipelineStripProps) {
  const [instruction, setInstruction] = useState("");
  const [targetChars, setTargetChars] = useState("2000");
  const [chapterLanguage, setChapterLanguage] = useState<"" | Language>("");
  const [busy, setBusy] = useState<string | null>(null);
  const [ackUnknown, setAckUnknown] = useState(false);

  const activeJob = selectedJobDetail?.job ?? jobs.find((j) => j.id === selectedJobId) ?? null;

  // Rule 3: Never default-check acknowledgeUnknown when switching jobs
  useEffect(() => {
    setAckUnknown(false);
  }, [activeJob?.id, activeJob?.outcomeUnknown]);

  const hasUnfinishedJob = jobs.some(
    (j) => j.status === "running" || j.status === "interrupted" || j.status === "failed",
  );

  async function handleStartChapter(e: React.FormEvent) {
    e.preventDefault();
    const chars = Number(targetChars);
    if (!Number.isInteger(chars) || chars < 300 || chars > 8000) return;
    setBusy("start");
    try {
      await onStartChapter(instruction.trim(), chars, chapterLanguage || undefined);
      setInstruction("");
    } finally {
      setBusy(null);
    }
  }

  async function runBusy(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="写作长任务管线与调用追踪" className="arc-surface-card space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-wide uppercase opacity-60">
            写作任务引擎 · jobs.start / resume / stop / discard
          </p>
          <h3 className="mt-1 text-base font-semibold tracking-tight">写下一章与任务进度追踪</h3>
        </div>
        <span className="rounded-full border border-[var(--arc-border-strong)] px-2.5 py-0.5 font-mono text-[11px] opacity-75">
          共 {jobs.length} 个任务
        </span>
      </div>

      {/* Write Next Chapter Form */}
      <form
        onSubmit={handleStartChapter}
        className="arc-surface-subtle flex flex-wrap items-end gap-2.5 p-3.5"
        aria-label="启动写下一章任务"
      >
        <label className="min-w-[14rem] flex-1">
          <span className="text-[11px] font-medium opacity-75">本章方向（可空，由引擎自动承接下一章）</span>
          <input
            type="text"
            maxLength={4000}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="例如：林砚用锈钥匙打开灯塔水门，发现钟胚拓片…"
            className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--arc-focus)]"
          />
        </label>
        <label className="w-28">
          <span className="text-[11px] font-medium opacity-75">目标字数</span>
          <input
            type="number"
            required
            min={300}
            max={8000}
            value={targetChars}
            onChange={(e) => setTargetChars(e.target.value)}
            aria-label="目标字数"
            className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3 py-1.5 font-mono text-xs outline-none focus:border-[var(--arc-focus)]"
          />
        </label>
        <label className="w-40">
          <span className="text-[11px] font-medium opacity-75">本章写作语言</span>
          <select
            aria-label="本章写作语言"
            value={chapterLanguage}
            onChange={(e) => setChapterLanguage(e.target.value as "" | Language)}
            className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1.5 text-xs"
          >
            <option value="">跟随设置（{LANGUAGE_LABEL[defaultLanguage].title}）</option>
            <option value="zh">{LANGUAGE_LABEL.zh.title}</option>
            <option value="en-zh">{LANGUAGE_LABEL["en-zh"].title}</option>
          </select>
        </label>
        <button
          type="submit"
          disabled={busy !== null || hasUnfinishedJob || hasOpenProposal}
          title={
            hasUnfinishedJob
              ? "当前书目仍有未结束任务，请先继续或放弃"
              : hasOpenProposal
                ? "请先确认或驳回当前待审提案"
                : undefined
          }
          className="arc-glass-pill-active rounded-full px-4 py-2 text-xs font-semibold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {busy === "start" ? "启动中…" : "写下一章"}
        </button>
      </form>

      {(hasUnfinishedJob || hasOpenProposal) && (
        <p className="text-[11px] opacity-70">
          {hasUnfinishedJob
            ? "提示：每本书同时仅运行一个未完成任务；请等待完成，或对下方任务点击「继续」/「放弃」。"
            : "提示：当前书目存在待作者确认的提案，请先在下方确认或驳回后再写下一章。"}
        </p>
      )}

      {jobs.length > 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
          {/* Job List */}
          <ul className="space-y-1.5" aria-label="任务列表">
            {jobs.map((job) => {
              const selected = activeJob?.id === job.id;
              return (
                <li key={job.id}>
                  <button
                    type="button"
                    onClick={() => onSelectJob(job.id)}
                    aria-current={selected ? "true" : undefined}
                    className={`w-full rounded-2xl border p-3 text-left text-xs transition ${
                      selected
                        ? "border-[var(--arc-border-strong)] bg-[var(--arc-accent-soft)]"
                        : "border-[var(--arc-border)] hover:bg-[var(--arc-accent-soft)]/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`rounded-full border px-2 py-0.2 text-[10px] font-medium ${jobTone(job.status)}`}>
                        {JOB_STATUS_LABEL[job.status]}
                      </span>
                      <span className="font-mono text-[10px] opacity-65">
                        {job.tokens > 0 ? `${job.tokens.toLocaleString()} tok` : ""}
                        {job.tokens > 0 && job.apiCny > 0 ? " · " : ""}
                        {job.apiCny > 0 ? formatCny(job.apiCny) : job.tokens === 0 ? "0" : ""}
                      </span>
                    </div>
                    <p className="mt-1.5 font-semibold">
                      {job.kind === "foundation"
                        ? "建书初始化任务"
                        : `写第 ${job.chapter ?? "?"} 章`}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] opacity-65">
                      {job.step ? `步骤：${STEP_NAME_LABEL[job.step]}` : "等待调度"}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Job Detail */}
          <div className="arc-surface-subtle space-y-4 p-4">
            {loadingJobDetail && !selectedJobDetail ? (
              <p className="text-xs opacity-65">正在加载任务详情…</p>
            ) : !activeJob ? (
              <p className="text-xs opacity-65">选择左侧任务查看步骤、调用 Trace 与上下文。</p>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--arc-border)] pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${jobTone(activeJob.status)}`}>
                        {JOB_STATUS_LABEL[activeJob.status]}
                      </span>
                      <span className="font-mono text-[11px] opacity-65">{activeJob.id}</span>
                      <span className="font-mono text-[11px] opacity-65">
                        套餐 {activeJob.tokens.toLocaleString()} token
                        {activeJob.apiCny > 0 ? ` · API ${formatCny(activeJob.apiCny)}` : ""}
                      </span>
                    </div>
                    {activeJob.error && (
                      <p role="alert" className="mt-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                        [{activeJob.error.code}] {activeJob.error.message}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeJob.status === "running" && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void runBusy("stop", () => onStopJob(activeJob.id))}
                        className="rounded-full border border-amber-500/45 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-200"
                      >
                        {busy === "stop" ? "停止中…" : "停止任务"}
                      </button>
                    )}

                    {(activeJob.status === "interrupted" || activeJob.status === "failed") && (
                      <>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void runBusy("discard", () => onDiscardJob(activeJob.id))}
                          className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
                        >
                          放弃任务
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null || (activeJob.outcomeUnknown && !ackUnknown)}
                          onClick={() =>
                            void runBusy("resume", () =>
                              onResumeJob(activeJob.id, activeJob.outcomeUnknown ? true : undefined),
                            )
                          }
                          className="arc-glass-pill-active rounded-full px-3.5 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {busy === "resume" ? "继续中…" : "继续任务"}
                        </button>
                      </>
                    )}

                    {activeJob.proposalId && (
                      <button
                        type="button"
                        onClick={() => onOpenProposal(activeJob.proposalId!)}
                        className="arc-glass-pill-active rounded-full px-3.5 py-1 text-xs font-semibold"
                      >
                        查看对应提案
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenTrace(activeJob.id)}
                      className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1 text-xs font-medium hover:bg-[var(--arc-accent-soft)]"
                    >
                      查看 Trace
                    </button>
                  </div>
                </div>

                {/* Rule 3: outcomeUnknown explicit consent */}
                {activeJob.outcomeUnknown &&
                  (activeJob.status === "interrupted" || activeJob.status === "failed") && (
                    <div
                      role="alert"
                      className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-3 text-xs"
                    >
                      <p className="font-semibold text-amber-900 dark:text-amber-200">
                        上一次请求已发出但没收到结果，继续可能重复计费
                      </p>
                      <label className="mt-2 flex cursor-pointer items-center gap-2 font-medium">
                        <input
                          type="checkbox"
                          checked={ackUnknown}
                          onChange={(e) => setAckUnknown(e.target.checked)}
                          className="h-4 w-4 rounded"
                        />
                        <span>我已确认知晓可能重复消耗额度，同意继续任务</span>
                      </label>
                    </div>
                  )}

                {selectedJobDetail && (
                  <div className="space-y-4">
                    {/* Steps */}
                    <div>
                      <h4 className="text-[11px] font-semibold tracking-wide uppercase opacity-60">
                        执行步骤（{selectedJobDetail.steps.length}）
                      </h4>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {selectedJobDetail.steps.map((st) => (
                          <div
                            key={st.id}
                            className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-semibold">{STEP_NAME_LABEL[st.name]}</span>
                            {st.round > 1 && <span className="ml-1 font-mono opacity-60">#{st.round}</span>}
                            <span className="ml-1.5 opacity-70">· {STEP_STATUS_LABEL[st.status]}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Calls Trace */}
                    {selectedJobDetail.calls.length > 0 && (
                      <div>
                        <h4 className="text-[11px] font-semibold tracking-wide uppercase opacity-60">
                          模型调用 Trace（{selectedJobDetail.calls.length} 次）
                        </h4>
                        <div className="mt-1.5 overflow-x-auto rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)]">
                          <table className="w-full text-left text-[11px]">
                            <thead className="border-b border-[var(--arc-border)] opacity-65">
                              <tr>
                                <th className="px-3 py-1.5">步骤</th>
                                <th className="px-3 py-1.5">后端 / 模型</th>
                                <th className="px-3 py-1.5">状态</th>
                                <th className="px-3 py-1.5">套餐 token / API 费用</th>
                                <th className="px-3 py-1.5">耗时</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--arc-border)] font-mono">
                              {selectedJobDetail.calls.map((call) => (
                                <tr key={call.id}>
                                  <td className="px-3 py-1.5 font-sans">{STEP_NAME_LABEL[call.step]}</td>
                                  <td className="px-3 py-1.5">
                                    {call.backend}
                                    {call.model ? ` / ${call.model}` : ""}
                                    {call.effort ? ` (${call.effort})` : ""}
                                  </td>
                                  <td className="px-3 py-1.5">{call.status}</td>
                                  <td className="px-3 py-1.5">
                                    {call.costCny !== null ? (
                                      <span>
                                        {formatCny(call.costCny, {
                                          backend: call.backend,
                                          unknown: call.status === "unknown",
                                        })}
                                        {call.output !== null && (
                                          <span className="ml-1.5 opacity-65">
                                            (出 {call.output.toLocaleString()}
                                            {call.thinking !== null ? ` 含思考 ${call.thinking.toLocaleString()}` : ""}
                                            {call.cacheRead ? ` · 缓存 ${call.cacheRead.toLocaleString()}` : ""})
                                          </span>
                                        )}
                                      </span>
                                    ) : (
                                      <span>
                                        {call.charged.toLocaleString()} / {call.estimate.toLocaleString()} tok
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-1.5">
                                    {call.durationMs !== null ? `${(call.durationMs / 1000).toFixed(1)}s` : "—"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* Context summary */}
                    {selectedJobDetail.context && (
                      <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold">上下文组装</span>
                          <span className="font-mono text-[11px] opacity-70">
                            {selectedJobDetail.context.tokens.toLocaleString()} /{" "}
                            {selectedJobDetail.context.budget.toLocaleString()} token
                          </span>
                        </div>
                        <p className="mt-1.5 text-[11px] opacity-80">
                          已纳入：{selectedJobDetail.context.included.length} 项（受保护{" "}
                          {selectedJobDetail.context.included.filter((i) => i.protected).length} 项）
                          {selectedJobDetail.context.omitted.length > 0
                            ? ` · 因超预算略去 ${selectedJobDetail.context.omitted.length} 项`
                            : ""}
                        </p>
                        {selectedJobDetail.context.gaps.length > 0 && (
                          <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                            资料缺口：{selectedJobDetail.context.gaps.join("；")}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Four-dimension review & issues */}
                    <VerifyIssuesView
                      issues={selectedJobDetail.issues}
                      reviews={selectedJobDetail.reviews}
                      title="四路核验结果"
                    />

                    {/* Draft preview */}
                    {selectedJobDetail.draft && (
                      <details className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] p-3 text-xs">
                        <summary className="cursor-pointer font-semibold">
                          草稿预览：{selectedJobDetail.draft.title}（
                          {selectedJobDetail.draft.text.length.toLocaleString()} 字）
                        </summary>
                        <p className="mt-2 max-h-48 overflow-y-auto leading-6 whitespace-pre-wrap opacity-85">
                          {selectedJobDetail.draft.text}
                        </p>
                      </details>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

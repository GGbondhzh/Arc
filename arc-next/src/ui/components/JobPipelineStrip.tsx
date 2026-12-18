import { useEffect, useState } from "react";
import type { Language } from "../../shared/domain.ts";
import type { JobDetail, JobItem } from "../lib/types.ts";
import { formatSpend } from "../lib/format.ts";
import { useArcQuery } from "../lib/use-arc.ts";

interface JobPipelineStripProps {
  bookId: string;
  jobs: JobItem[];
  selectedJobId: string;
  selectedJobDetail: JobDetail | null;
  hasOpenProposal: boolean;
  onSelectJob: (jobId: string) => void;
  onStartChapter: (instruction: string, targetChars: number, language?: Language) => Promise<void>;
  onStartVolume: (volume: number, instruction: string) => Promise<void>;
  onResumeJob: (jobId: string, acknowledgeUnknown?: boolean) => Promise<void>;
  onStopJob: (jobId: string) => Promise<void>;
  onDiscardJob: (jobId: string) => Promise<void>;
}

const PHASES = ["构思情节", "撰写正文", "检查前后一致", "交给你过目"] as const;
const VOLUME_PHASES = ["回顾前情", "逐章排纲", "交给你过目"] as const;

function phaseOf(job: JobItem): number {
  if (job.kind === "volume") return job.status === "ready" || job.step === "propose" ? 2 : job.step === "outline" ? 1 : 0;
  if (job.status === "ready") return 3;
  switch (job.step) {
    case null:
    case "foundation.frame":
    case "foundation.cast":
    case "localize":
    case "plan":
    case "context":
      return 0;
    case "draft":
      return 1;
    case "propose":
      return 3;
    default:
      return 2;
  }
}

const LENGTH_PRESETS = [
  { value: "1200", label: "短（约 1,200 字）" },
  { value: "2000", label: "标准（约 2,000 字）" },
  { value: "3500", label: "长（约 3,500 字）" },
] as const;

function jobTitle(job: JobItem): string {
  if (job.kind === "foundation") return "搭建故事设定";
  if (job.spec.kind === "volume") return `排第 ${job.spec.volume} 卷章纲`;
  return `第 ${job.chapter ?? "?"} 章`;
}

export function JobPipelineStrip({
  bookId,
  jobs,
  selectedJobId,
  selectedJobDetail,
  hasOpenProposal,
  onSelectJob,
  onStartChapter,
  onStartVolume,
  onResumeJob,
  onStopJob,
  onDiscardJob,
}: JobPipelineStripProps) {
  const [instruction, setInstruction] = useState("");
  const [targetChars, setTargetChars] = useState("2000");
  const [busy, setBusy] = useState<string | null>(null);
  const [ackUnknown, setAckUnknown] = useState(false);
  const [volumeIdea, setVolumeIdea] = useState("");
  const [skipOutlineFor, setSkipOutlineFor] = useState<number | null>(null);
  const [reoutline, setReoutline] = useState(false);
  const next = useArcQuery("chapters.next", { bookId }).data;



  const unfinishedJob =
    jobs.find((j) => j.status === "running" || j.status === "interrupted" || j.status === "failed") ?? null;
  const hasUnfinishedJob = unfinishedJob !== null;
  const currentJob = unfinishedJob ? (selectedJobDetail?.job.id === unfinishedJob.id ? selectedJobDetail.job : unfinishedJob) : null;

  useEffect(() => {
    if (unfinishedJob && selectedJobId !== unfinishedJob.id) onSelectJob(unfinishedJob.id);
  }, [unfinishedJob?.id, selectedJobId, onSelectJob]);

  useEffect(() => {
    setAckUnknown(false);
  }, [currentJob?.id, currentJob?.outcomeUnknown]);

  async function handleStartChapter(e: React.FormEvent) {
    e.preventDefault();
    const chars = Number(targetChars);
    if (!Number.isInteger(chars) || chars < 300 || chars > 8000) return;
    setBusy("start");
    try {
      await onStartChapter(instruction.trim(), chars);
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

  const phase = currentJob ? phaseOf(currentJob) : 0;
  const showVolume = !!next?.volume && (!next.outline || reoutline) && skipOutlineFor !== next.chapter && !hasUnfinishedJob && !hasOpenProposal;
  const stopped = currentJob !== null && (currentJob.status === "interrupted" || currentJob.status === "failed");

  return (
    <div className="space-y-4">
      {currentJob && (
        <section aria-label="当前写作进度" className="arc-surface-card space-y-5 p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p
                className={`text-xs font-semibold ${
                  stopped ? "text-amber-700 dark:text-amber-300" : "text-sky-700 dark:text-sky-300"
                }`}
              >
                {currentJob.status === "running" ? (currentJob.kind === "volume" ? "正在排" : "正在写") : currentJob.status === "failed" ? "写作出错，已暂停" : "已暂停"}
              </p>
              <h3 className="mt-1 text-xl font-semibold tracking-tight">
                {jobTitle(currentJob)}
              </h3>
              <p className="mt-1 text-xs opacity-60">
                已用 {formatSpend(currentJob.tokens, currentJob.apiCny)}
              </p>
              {currentJob.error && (
                <p role="alert" className="mt-2 text-sm text-rose-700 dark:text-rose-300">
                  {currentJob.error.message}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {currentJob.status === "running" && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void runBusy("stop", () => onStopJob(currentJob.id))}
                  className="rounded-xl border border-[var(--arc-border-strong)] px-4 py-2 text-sm font-medium hover:bg-[var(--arc-accent-soft)] disabled:opacity-45"
                >
                  {busy === "stop" ? "暂停中…" : "暂停"}
                </button>
              )}
              {stopped && (
                <>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void runBusy("discard", () => onDiscardJob(currentJob.id))}
                    className="rounded-xl border border-[var(--arc-border-strong)] px-4 py-2 text-sm font-medium hover:bg-[var(--arc-accent-soft)] disabled:opacity-45"
                  >
                    {currentJob.kind === "chapter" ? "放弃这一章" : "放弃"}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null || (currentJob.outcomeUnknown && !ackUnknown)}
                    onClick={() =>
                      void runBusy("resume", () =>
                        onResumeJob(currentJob.id, currentJob.outcomeUnknown ? true : undefined),
                      )
                    }
                    className="arc-glass-pill-active rounded-xl px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {busy === "resume" ? "继续中…" : currentJob.kind === "chapter" ? "继续写" : "继续"}
                  </button>
                </>
              )}
            </div>
          </div>

          <ol className={`grid grid-cols-2 gap-3 ${currentJob.kind === "volume" ? "sm:grid-cols-3" : "sm:grid-cols-4"}`} aria-label="写作进度">
            {(currentJob.kind === "volume" ? VOLUME_PHASES : PHASES).map((label, idx) => {
              const done = idx < phase;
              const current = idx === phase;
              return (
                <li key={label} className="space-y-1.5" aria-current={current ? "step" : undefined}>
                  <div
                    className={`h-1.5 rounded-full ${
                      done
                        ? "bg-emerald-600"
                        : current
                          ? stopped
                            ? "bg-amber-500"
                            : "animate-pulse bg-sky-600"
                          : "bg-[var(--arc-accent-soft)]"
                    }`}
                  />
                  <p className={`text-sm font-medium ${done || current ? "" : "opacity-55"}`}>{label}</p>
                  <p className="text-xs opacity-60">{done ? "已完成" : current ? (stopped ? "已暂停" : "进行中") : "等待中"}</p>
                </li>
              );
            })}
          </ol>

          {currentJob.outcomeUnknown && stopped ? (
            <div role="alert" className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-3.5 text-sm">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                上一次请求已经发出，但没收到结果。继续可能会多扣一次费用。
              </p>
              <label className="mt-2 flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={ackUnknown}
                  onChange={(e) => setAckUnknown(e.target.checked)}
                  className="h-4 w-4 rounded"
                />
                <span>我知道可能重复扣费，继续</span>
              </label>
            </div>
          ) : (
            currentJob.status === "running" && (
              <p className="text-xs opacity-65">可以关掉窗口，回来时会从断点继续。</p>
            )
          )}
        </section>
      )}

      {showVolume && next?.volume && (
        <section aria-label="排本卷章纲" className="arc-surface-card space-y-3 p-6">
          <div>
            <p className="text-xs font-semibold text-sky-700 dark:text-sky-300">第 {next.volume.number} 卷 · 第 {next.volume.fromChapter}–{next.volume.toChapter} 章</p>
            <h3 className="mt-1 text-base font-semibold tracking-tight">{reoutline ? "重排" : "先给"}「{next.volume.title}」{reoutline ? "剩下的章纲" : "排章纲"}</h3>
            <p className="mt-1 text-sm opacity-75">
              这一卷还有 {next.remaining} 章没写。Arc 会按这一卷的任务逐章排出要写什么，你过目确认后，每章都照着章纲写，前后更连贯。
            </p>
          </div>
          <label className="block">
            <span className="text-sm opacity-75">对这一卷有什么想法？可以留空</span>
            <textarea
              rows={2}
              maxLength={4000}
              value={volumeIdea}
              onChange={(e) => setVolumeIdea(e.target.value)}
              placeholder="例如：前两章就要有一次反杀，卷末苏晚的身份要揭开"
              className="mt-1.5 w-full resize-y rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--arc-focus)]"
            />
          </label>
          <div className="flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => (reoutline ? setReoutline(false) : setSkipOutlineFor(next.chapter))}
              className="rounded-xl px-3 py-2 text-sm opacity-70 hover:opacity-100"
            >
              {reoutline ? "不重排了" : "这次先不排，直接写"}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void runBusy("volume", async () => { await onStartVolume(next.volume!.number, volumeIdea.trim()); setVolumeIdea(""); setReoutline(false); })}
              className="arc-glass-pill-active rounded-xl px-5 py-2.5 text-sm font-semibold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busy === "volume" ? "正在开始…" : "排本卷章纲"}
            </button>
          </div>
        </section>
      )}

      <section aria-label="写下一章" className={showVolume ? "hidden" : "arc-surface-card space-y-3 p-6"}>
        <h3 className="text-base font-semibold tracking-tight">写下一章{next ? `（第 ${next.chapter} 章）` : ""}</h3>
        {next?.outline && !hasUnfinishedJob && !hasOpenProposal && (
          <div className="rounded-xl border border-[var(--arc-border)] p-4 text-sm" aria-label="本章章纲">
            <p className="text-xs font-semibold opacity-70">本章章纲{next.outline.title ? ` · ${next.outline.title}` : ""}</p>
            <p className="mt-1.5">{next.outline.goal}</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 opacity-85">
              {next.outline.events.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ol>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="opacity-60">本卷剩下的 {next.remaining} 章已排好 {next.outlined} 章。想换个写法，在下面写补充，Arc 以你的要求为准。</span>
              <button type="button" onClick={() => setReoutline(true)} className="opacity-70 underline-offset-2 hover:underline hover:opacity-100">
                重排本卷章纲
              </button>
            </div>
          </div>
        )}
        {hasUnfinishedJob || hasOpenProposal ? (
          <p className="text-sm opacity-70">
            {hasUnfinishedJob ? "上面这一章还没写完，完成或放弃后再继续。" : "先处理上面写好的内容，再继续往下写。"}
          </p>
        ) : null}
        <form
          onSubmit={handleStartChapter}
          className={hasUnfinishedJob || hasOpenProposal ? "hidden" : "space-y-3"}
          aria-label="启动写下一章任务"
        >
          <label className="block">
            <span className="text-sm opacity-75">{next?.outline ? "还有补充吗？可以留空，按章纲写" : "下一章想写什么？可以留空，让 Arc 接着往下写"}</span>
            <textarea
              rows={2}
              maxLength={4000}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="例如：林砚用锈钥匙打开灯塔水门，发现钟胚拓片…"
              className="mt-1.5 w-full resize-y rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--arc-focus)]"
            />
          </label>
          <div className="flex flex-wrap items-end gap-3">
              <label className="flex items-center gap-2 text-sm">
                <span className="opacity-75">篇幅</span>
                <select
                  aria-label="篇幅"
                  value={LENGTH_PRESETS.some((p) => p.value === targetChars) ? targetChars : "2000"}
                  onChange={(e) => setTargetChars(e.target.value)}
                  className="rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-2 text-sm"
                >
                  {LENGTH_PRESETS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
            <button
              type="submit"
              disabled={busy !== null || hasUnfinishedJob || hasOpenProposal}
              className="arc-glass-pill-active ml-auto rounded-xl px-5 py-2.5 text-sm font-semibold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busy === "start" ? "正在开始…" : "写下一章"}
            </button>
          </div>
        </form>
      </section>

    </div>
  );
}

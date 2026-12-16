import { useMemo } from "react";
import {
  JOB_STATUS_LABEL,
  STEP_NAME_LABEL,
  STEP_STATUS_LABEL,
  formatCny,
  type JobDetail,
  type JobItem,
} from "../lib/arc-client.ts";

interface TracePanelProps {
  bookTitle: string;
  jobs: JobItem[];
  selectedJobId: string;
  selectedJobDetail: JobDetail | null;
  loading: boolean;
  onSelectJob: (jobId: string) => void;
}

const PARALLEL_REVIEWS = new Set([
  "review.character",
  "review.hook",
  "review.timeline",
  "review.style",
]);

function stepDurationMs(startedAt: string, endedAt: string | null): number | null {
  if (!endedAt) return null;
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

export function TracePanel({
  bookTitle,
  jobs,
  selectedJobId,
  selectedJobDetail,
  loading,
  onSelectJob,
}: TracePanelProps) {
  const activeJob = selectedJobDetail?.job ?? jobs.find((j) => j.id === selectedJobId) ?? null;

  // Group timeline rows so parallel review.* steps render side-by-side
  const timelineBlocks = useMemo(() => {
    if (!selectedJobDetail) return [];
    type StepRow = JobDetail["steps"][number];
    const blocks: Array<{ kind: "single"; step: StepRow } | { kind: "parallel"; steps: StepRow[] }> = [];
    for (const step of selectedJobDetail.steps) {
      if (PARALLEL_REVIEWS.has(step.name)) {
        const last = blocks[blocks.length - 1];
        if (last && last.kind === "parallel") {
          last.steps.push(step);
        } else {
          blocks.push({ kind: "parallel", steps: [step] });
        }
      } else {
        blocks.push({ kind: "single", step });
      }
    }
    return blocks;
  }, [selectedJobDetail]);

  const callsByStep = useMemo(() => {
    const map = new Map<string, JobDetail["calls"]>();
    if (!selectedJobDetail) return map;
    for (const c of selectedJobDetail.calls) {
      const list = map.get(c.step) ?? [];
      list.push(c);
      map.set(c.step, list);
    }
    return map;
  }, [selectedJobDetail]);

  function renderStepCard(step: JobDetail["steps"][number]) {
    const dur = stepDurationMs(step.startedAt, step.endedAt);
    const stepCalls = callsByStep.get(step.name) ?? [];
    return (
      <div
        key={step.id}
        className="arc-surface-subtle space-y-2.5 p-3.5 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">{STEP_NAME_LABEL[step.name]}</span>
            {step.round > 1 && <span className="font-mono text-[10px] opacity-65">第 {step.round} 轮</span>}
            <span className="rounded-full border border-[var(--arc-border-strong)] px-2 py-0.2 text-[10px]">
              {STEP_STATUS_LABEL[step.status]}
            </span>
          </div>
          <span className="font-mono text-[10px] opacity-65">
            {dur !== null ? `${(dur / 1000).toFixed(1)}s` : step.startedAt.slice(11, 19)}
          </span>
        </div>

        {step.error && (
          <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300">{step.error}</p>
        )}

        {stepCalls.length > 0 && (
          <ul className="space-y-2">
            {stepCalls.map((call) => (
              <li
                key={call.id}
                className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] p-2.5 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold">
                    {call.backend}
                    {call.model ? ` / ${call.model}` : ""}
                    {call.effort ? ` (${call.effort})` : ""}
                  </span>
                  <span className="font-mono opacity-75">
                    {call.status} · {call.durationMs !== null ? `${(call.durationMs / 1000).toFixed(1)}s` : "—"}
                  </span>
                </div>

                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] opacity-80">
                  {call.costCny !== null ? (
                    <span className="font-semibold">
                      API {formatCny(call.costCny, { backend: call.backend, unknown: call.status === "unknown" })}
                    </span>
                  ) : (
                    <span className="font-semibold">
                      套餐 {call.charged.toLocaleString()} / 预估 {call.estimate.toLocaleString()} tok
                    </span>
                  )}
                  {call.input !== null && <span>输入 {call.input.toLocaleString()}</span>}
                  {call.cacheRead !== null && call.cacheRead > 0 && (
                    <span>缓存命中 {call.cacheRead.toLocaleString()}</span>
                  )}
                  {call.cacheWrite !== null && call.cacheWrite > 0 && (
                    <span>缓存写入 {call.cacheWrite.toLocaleString()}</span>
                  )}
                  {call.output !== null && (
                    <span>
                      输出 {call.output.toLocaleString()}
                      {call.thinking !== null ? `（含思考 ${call.thinking.toLocaleString()}，不叠加）` : ""}
                    </span>
                  )}
                </div>

                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] opacity-60">
                  <span>skill: {call.skillHash.slice(0, 8)}</span>
                  <span>context: {call.contextHash.slice(0, 8)}</span>
                  <span>tuning: {call.tuning !== null ? `v${call.tuning}` : "内置"}</span>
                </div>

                {call.error && (
                  <p className="mt-1 text-[11px] text-rose-700 dark:text-rose-300">{call.error}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <section aria-label="任务 Trace 时间线" className="space-y-4">
      <div className="arc-surface-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              全链路 Trace · 《{bookTitle}》 · 不记录提示词正文
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              步骤时间线、并行核验与模型调用追踪
            </h2>
          </div>

          {jobs.length > 0 && (
            <label className="flex items-center gap-2 text-xs">
              <span className="opacity-70">切换任务</span>
              <select
                aria-label="选择 Trace 任务"
                value={activeJob?.id ?? ""}
                onChange={(e) => onSelectJob(e.target.value)}
                className="rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface-subtle)] px-3 py-1.5 text-xs font-medium"
              >
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.kind === "foundation" ? "建书任务" : `第 ${j.chapter ?? "?"} 章`} · {JOB_STATUS_LABEL[j.status]}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* Top Totals: Plan Tokens vs API RMB strictly separated */}
        {activeJob && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="arc-surface-subtle p-3.5 text-xs">
              <p className="opacity-65">套餐 Token 合计（job.tokens）</p>
              <p className="mt-1 font-mono text-base font-semibold">
                {activeJob.tokens.toLocaleString()} token
              </p>
            </div>
            <div className="arc-surface-subtle p-3.5 text-xs">
              <p className="opacity-65">API 金额合计（job.apiCny）</p>
              <p className="mt-1 font-mono text-base font-semibold">
                {formatCny(activeJob.apiCny)}
              </p>
            </div>
            <div className="arc-surface-subtle p-3.5 text-xs">
              <p className="opacity-65">任务状态 / 调用次数</p>
              <p className="mt-1 text-sm font-semibold">
                {JOB_STATUS_LABEL[activeJob.status]} · {selectedJobDetail?.calls.length ?? 0} 次调用
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="arc-surface-card p-5">
        {loading && !selectedJobDetail ? (
          <p className="py-10 text-center text-sm opacity-65">正在加载 Trace 时间线…</p>
        ) : !activeJob || timelineBlocks.length === 0 ? (
          <p className="py-10 text-center text-sm opacity-65">
            当前书目暂无任务记录。前往「工作台」启动建书或写章后即可查看完整 Trace。
          </p>
        ) : (
          <div className="space-y-3" aria-label="步骤时间线">
            {timelineBlocks.map((block, idx) =>
              block.kind === "parallel" ? (
                <div key={`parallel-${idx}`} className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase opacity-60">
                    四路并行核验（同时执行）
                  </p>
                  <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-4">
                    {block.steps.map((st) => renderStepCard(st))}
                  </div>
                </div>
              ) : (
                <div key={`single-${block.step.id}`}>{renderStepCard(block.step)}</div>
              ),
            )}
          </div>
        )}
      </div>
    </section>
  );
}

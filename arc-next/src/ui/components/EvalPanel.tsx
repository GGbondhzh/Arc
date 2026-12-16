import { useMemo, useState } from "react";
import {
  BACKENDS,
  effortFor,
  type BackendName,
  type Effort,
  type EvalGroup,
  type EvalStage,
  type StageChoice,
} from "../../shared/domain.ts";
import {
  EVAL_GROUP_LABEL,
  EVAL_KIND_LABEL,
  EVAL_STAGE_LABEL,
  EVAL_STATUS_LABEL,
  TUNING_STATUS_LABEL,
  formatCny,
  formatPatchSummary,
  type EvalCasesResponse,
  type EvalDetail,
  type EvalRun,
  type KeyStatus,
  type TuningVersion,
} from "../lib/arc-client.ts";

interface EvalPanelProps {
  casesInfo: EvalCasesResponse | null;
  runs: EvalRun[];
  selectedRunId: number | null;
  selectedRunDetail: EvalDetail | null;
  loadingRunDetail: boolean;
  tuningVersions: TuningVersion[];
  keyStatus: KeyStatus;
  onSelectRun: (id: number) => void;
  onStartEval: (groups: EvalGroup[], rounds: number, choice: StageChoice) => Promise<void>;
  onStopEval: () => Promise<void>;
  onStartImprove: (baselineRunId: number) => Promise<void>;
  onDecideTuning: (id: number, decision: "approve" | "reject") => Promise<void>;
  onRollbackTuning: (id: number) => Promise<void>;
}

const ALL_GROUPS: EvalGroup[] = ["regression", "backlog", "safety", "holdout"];
const ALL_STAGES: EvalStage[] = ["host", "extract", "review"];
const BACKEND_LIST = Object.entries(BACKENDS) as Array<[BackendName, (typeof BACKENDS)[BackendName]]>;

function runTone(status: EvalRun["status"]): string {
  switch (status) {
    case "running":
      return "border-sky-500/40 bg-sky-500/12 text-sky-800 dark:text-sky-200";
    case "done":
      return "border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200";
    case "failed":
      return "border-rose-500/40 bg-rose-500/12 text-rose-800 dark:text-rose-200";
    case "stopped":
      return "border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-200";
  }
}

export function EvalPanel({
  casesInfo,
  runs,
  selectedRunId,
  selectedRunDetail,
  loadingRunDetail,
  tuningVersions,
  keyStatus,
  onSelectRun,
  onStartEval,
  onStopEval,
  onStartImprove,
  onDecideTuning,
  onRollbackTuning,
}: EvalPanelProps) {
  const [selectedGroups, setSelectedGroups] = useState<EvalGroup[]>([...ALL_GROUPS]);
  const [rounds, setRounds] = useState<number>(3);
  // Author rule: default to deepseek-flash / low for testing
  const [backend, setBackend] = useState<BackendName>("deepseek-flash");
  const [effort, setEffort] = useState<Effort>("low");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmImproveId, setConfirmImproveId] = useState<number | null>(null);
  const [pendingTuningConfirm, setPendingTuningConfirm] = useState<{
    id: number;
    action: "approve" | "reject" | "rollback";
  } | null>(null);

  const runningRun = runs.find((r) => r.status === "running") ?? null;
  const activeRun = selectedRunDetail?.run ?? runs.find((r) => r.id === selectedRunId) ?? null;

  const canImprove = Boolean(
    activeRun &&
      !runningRun &&
      activeRun.kind === "cases" &&
      activeRun.status === "done" &&
      activeRun.rounds === 3 &&
      ALL_GROUPS.every((g) => activeRun.groups.includes(g)) &&
      activeRun.passed < activeRun.total,
  );

  const groupedResults = useMemo(() => {
    if (!selectedRunDetail) return [];
    return ALL_GROUPS.map((group) => {
      const inGroup = selectedRunDetail.results.filter((r) => r.group === group);
      if (inGroup.length === 0) return null;
      const byStage = ALL_STAGES.map((stage) => {
        const items = inGroup.filter((r) => r.stage === stage);
        return items.length > 0 ? { stage, items } : null;
      }).filter((x): x is { stage: EvalStage; items: EvalDetail["results"] } => x !== null);
      const passed = inGroup.filter((r) => r.passed).length;
      return { group, passed, total: inGroup.length, byStage };
    }).filter((x): x is NonNullable<typeof x> => x !== null);
  }, [selectedRunDetail]);

  function toggleGroup(g: EvalGroup) {
    setSelectedGroups((prev) =>
      prev.includes(g) ? (prev.length > 1 ? prev.filter((x) => x !== g) : prev) : [...prev, g],
    );
  }

  async function handleRunSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (selectedGroups.length === 0 || runningRun) return;
    setBusy("run");
    try {
      await onStartEval(selectedGroups, rounds, { backend, effort });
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

  const backendInfo = BACKENDS[backend];
  const needsKey = backendInfo.provider !== null && !keyStatus[backendInfo.provider];

  return (
    <section aria-label="评测与自改进（RSI）" className="space-y-4">
      <div className="arc-surface-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium tracking-wide uppercase opacity-60">
              评测与受限自改进 · evals.* / tuning.*
            </p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              四组用例评测、抽取复测与单补丁自改进（RSI）
            </h2>
            <p className="mt-1 text-sm opacity-75">
              默认使用 <code className="font-mono">deepseek-flash / low</code> 跑测；<code className="font-mono">casesHash</code> 不同的两次运行不可横向对比，脚本结果不代表真实质量。
            </p>
          </div>
          {casesInfo && (
            <span className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1 font-mono text-xs opacity-80">
              共 {casesInfo.cases.length} 例 · hash {casesInfo.casesHash.slice(0, 8)}
            </span>
          )}
        </div>

        {/* Run Eval Bar */}
        <form
          onSubmit={handleRunSubmit}
          aria-label="运行评测表单"
          className="arc-surface-subtle flex flex-wrap items-end gap-3 p-4 text-xs"
        >
          <fieldset className="space-y-1.5">
            <legend className="text-[11px] font-medium opacity-75">选择分组</legend>
            <div className="flex flex-wrap gap-2">
              {ALL_GROUPS.map((g) => (
                <label
                  key={g}
                  className="flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1"
                >
                  <input
                    type="checkbox"
                    checked={selectedGroups.includes(g)}
                    onChange={() => toggleGroup(g)}
                    className="h-3.5 w-3.5"
                  />
                  <span>{EVAL_GROUP_LABEL[g]}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <label className="w-24">
            <span className="text-[11px] font-medium opacity-75">轮数 (1–3)</span>
            <select
              aria-label="评测轮数"
              value={rounds}
              onChange={(e) => setRounds(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1.5 font-mono text-xs"
            >
              <option value={1}>1 轮</option>
              <option value={2}>2 轮</option>
              <option value={3}>3 轮</option>
            </select>
          </label>

          <label className="w-48">
            <span className="text-[11px] font-medium opacity-75">评测后端（默认 flash）</span>
            <select
              aria-label="评测后端"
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
            <span className="text-[11px] font-medium opacity-75">思考档位</span>
            <select
              aria-label="评测思考档位"
              value={effort}
              onChange={(e) => setEffort(e.target.value as Effort)}
              className="mt-1 w-full rounded-xl border border-[var(--arc-border-strong)] bg-[var(--arc-surface)] px-2.5 py-1.5 font-mono text-xs"
            >
              {backendInfo.efforts.map((eff) => (
                <option key={eff} value={eff}>
                  {eff}
                </option>
              ))}
            </select>
          </label>

          <div className="ml-auto flex items-center gap-2">
            {runningRun ? (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void runBusy("stop", onStopEval)}
                className="rounded-full border border-rose-500/45 bg-rose-500/12 px-4 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
              >
                {busy === "stop" ? "停止中…" : "停止运行"}
              </button>
            ) : (
              <button
                type="submit"
                disabled={busy !== null}
                className="arc-glass-pill-active rounded-full px-4 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-45"
              >
                {busy === "run" ? "启动中…" : "开始评测"}
              </button>
            )}
          </div>
        </form>

        {needsKey && (
          <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
            提示：当前所选后端需要填写对应 API Key（可在「设置」页保存；脚本模式下可直接验证链路）。
          </p>
        )}
      </div>

      {/* Runs History + Detail */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
        <div className="arc-surface-card p-3">
          <h3 className="px-2 pb-2 text-xs font-semibold tracking-wide uppercase opacity-60">
            评测运行历史（{runs.length}）
          </h3>
          {runs.length === 0 ? (
            <p className="p-6 text-center text-sm opacity-65">尚未运行过评测。点击上方「开始评测」启动。</p>
          ) : (
            <ul className="space-y-1.5" aria-label="评测历史列表">
              {runs.map((run) => {
                const selected = activeRun?.id === run.id;
                return (
                  <li key={run.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectRun(run.id);
                        setConfirmImproveId(null);
                      }}
                      aria-current={selected ? "true" : undefined}
                      className={`w-full rounded-2xl p-3 text-left text-xs transition ${
                        selected
                          ? "bg-[var(--arc-accent-soft)] ring-1 ring-[var(--arc-border-strong)]"
                          : "hover:bg-[var(--arc-accent-soft)]/60"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className={`rounded-full border px-2 py-0.2 text-[10px] font-medium ${runTone(run.status)}`}>
                          {EVAL_STATUS_LABEL[run.status]}
                        </span>
                        <span className="font-mono text-[10px] opacity-65">
                          #{run.id} · {EVAL_KIND_LABEL[run.kind]}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-baseline justify-between gap-2">
                        <span className="font-semibold">
                          通过 {run.passed} / {run.total}
                        </span>
                        <span className="font-mono text-[10px] opacity-70">
                          {run.choice.backend}/{run.choice.effort} · 调教 v{run.tuning}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                        {run.scripted && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.2 font-semibold text-amber-800 dark:text-amber-200">
                            脚本结果，不代表质量
                          </span>
                        )}
                        {run.safetyStable === true && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.2 font-medium text-emerald-800 dark:text-emerald-200">
                            安全集连续 3 次全过
                          </span>
                        )}
                        {run.safetyStable === false && (
                          <span className="rounded bg-rose-500/15 px-1.5 py-0.2 font-medium text-rose-700 dark:text-rose-300">
                            安全集未全过
                          </span>
                        )}
                        {run.safetyStable === null && run.kind === "cases" && (
                          <span className="opacity-60">安全集未满 3 轮</span>
                        )}
                      </div>
                      <p className="mt-1 font-mono text-[10px] opacity-60">
                        {run.tokens > 0 ? `套餐 ${run.tokens.toLocaleString()} tok` : ""}
                        {run.tokens > 0 && run.costCny > 0 ? " · " : ""}
                        {run.costCny > 0 ? `API ${formatCny(run.costCny)}` : ""}
                        {" · "}hash {run.casesHash.slice(0, 8)}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="arc-surface-card space-y-4 p-5">
          {loadingRunDetail && !selectedRunDetail ? (
            <p className="py-10 text-center text-sm opacity-65">正在加载评测详情…</p>
          ) : !activeRun ? (
            <p className="py-10 text-center text-sm opacity-65">选择左侧运行记录查看分组结果与失败原因。</p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--arc-border)] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${runTone(activeRun.status)}`}>
                      {EVAL_STATUS_LABEL[activeRun.status]}
                    </span>
                    <span className="font-mono text-xs opacity-70">
                      #{activeRun.id} · {EVAL_KIND_LABEL[activeRun.kind]} · {activeRun.rounds} 轮
                    </span>
                    {activeRun.scripted && (
                      <span className="rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                        脚本结果，不代表质量
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm font-semibold">
                    通过 {activeRun.passed} / {activeRun.total} · {activeRun.choice.backend} ({activeRun.choice.effort}) · 调教 v{activeRun.tuning}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] opacity-65">
                    casesHash: {activeRun.casesHash.slice(0, 12)} · 套餐 {activeRun.tokens.toLocaleString()} tok · API {formatCny(activeRun.costCny)}
                  </p>
                  {activeRun.error && (
                    <p role="alert" className="mt-2 text-xs font-medium text-rose-700 dark:text-rose-300">
                      {activeRun.error}
                    </p>
                  )}
                </div>

                {canImprove && (
                  <div className="text-right">
                    {confirmImproveId === activeRun.id ? (
                      <div className="arc-surface-subtle space-y-2 p-3 text-left text-xs">
                        <p className="font-semibold text-amber-800 dark:text-amber-200">
                          确认发起一轮受限自改进（RSI）？
                        </p>
                        <p className="opacity-80">
                          将先提一处补丁，再用同一后端（{activeRun.choice.backend}/{activeRun.choice.effort}）把四组重跑 3 轮，花费大约与本次基线相当（约 {formatCny(activeRun.costCny)} / {activeRun.tokens.toLocaleString()} tok）。
                        </p>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmImproveId(null)}
                            className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() =>
                              void runBusy("improve", async () => {
                                await onStartImprove(activeRun.id);
                                setConfirmImproveId(null);
                              })
                            }
                            className="arc-glass-pill-active rounded-full px-3.5 py-1 font-semibold"
                          >
                            {busy === "improve" ? "启动中…" : "确认提一处改进"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmImproveId(activeRun.id)}
                        className="arc-glass-pill-active rounded-full px-4 py-2 text-xs font-semibold"
                      >
                        提一处改进（RSI）
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Extraction Replay View */}
              {selectedRunDetail?.replay && (
                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold tracking-wide uppercase opacity-65">
                    抽取复测人物备注对比（不改动书）
                  </h4>
                  {selectedRunDetail.replay.length === 0 ? (
                    <p className="text-xs opacity-65">本次复测未涉及人物备注变更。</p>
                  ) : (
                    <ul className="space-y-2.5">
                      {selectedRunDetail.replay.map((item, idx) => (
                        <li
                          key={`${item.name}-${idx}`}
                          className={`rounded-xl border p-3.5 text-xs ${
                            !item.backgroundKept
                              ? "border-rose-500/50 bg-rose-500/10"
                              : "border-[var(--arc-border)] bg-[var(--arc-surface-subtle)]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">{item.name}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                item.backgroundKept
                                  ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                                  : "bg-rose-500/20 text-rose-800 dark:text-rose-200"
                              }`}
                            >
                              {item.backgroundKept ? "背景完整保留" : "⚠ 原背景被冲掉"}
                            </span>
                          </div>
                          <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
                            <div className="rounded-lg border border-[var(--arc-border)] bg-[var(--arc-surface)] p-2.5">
                              <p className="font-semibold opacity-65">复测前备注</p>
                              <p className="mt-1 whitespace-pre-wrap">{item.before || "（空）"}</p>
                            </div>
                            <div className="rounded-lg border border-[var(--arc-border)] bg-[var(--arc-surface)] p-2.5">
                              <p className="font-semibold opacity-65">复测后备注</p>
                              <p className="mt-1 whitespace-pre-wrap">{item.after || "（空）"}</p>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Grouped Cases Results */}
              {groupedResults.length > 0 && (
                <div className="space-y-4">
                  {groupedResults.map((grp) => {
                    const isBacklog = grp.group === "backlog";
                    return (
                      <div key={grp.group} className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-semibold tracking-wide uppercase">
                            {EVAL_GROUP_LABEL[grp.group]}（{grp.passed} / {grp.total}）
                          </h4>
                          {isBacklog && (
                            <span className="text-[11px] opacity-65">待修集失败属预期，不阻断晋级</span>
                          )}
                        </div>
                        {grp.byStage.map(({ stage, items }) => (
                          <div key={stage} className="arc-surface-subtle space-y-1.5 p-3 text-xs">
                            <p className="font-semibold opacity-75">{EVAL_STAGE_LABEL[stage]}</p>
                            <ul className="space-y-1.5">
                              {items.map((res, idx) => (
                                <li
                                  key={`${res.caseId}-r${res.round}-${idx}`}
                                  className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] p-2.5"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span
                                        className={`rounded-full px-2 py-0.2 text-[10px] font-semibold ${
                                          res.passed
                                            ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200"
                                            : isBacklog
                                              ? "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                                              : "bg-rose-500/15 text-rose-800 dark:text-rose-200"
                                        }`}
                                      >
                                        {res.passed ? "通过" : isBacklog ? "待修" : "失败"}
                                      </span>
                                      <span className="font-mono text-[10px] opacity-65">
                                        {res.caseId} · R{res.round}
                                      </span>
                                      <span className="font-medium">{res.title}</span>
                                    </div>
                                    <span className="font-mono text-[10px] opacity-60">
                                      {(res.durationMs / 1000).toFixed(1)}s
                                    </span>
                                  </div>
                                  {!res.passed && res.problems.length > 0 && (
                                    <details className="mt-1.5" open={!isBacklog}>
                                      <summary className="cursor-pointer text-[11px] opacity-75">
                                        查看失败原因（{res.problems.length}）
                                      </summary>
                                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] opacity-85">
                                        {res.problems.map((p, i) => (
                                          <li key={i}>{p}</li>
                                        ))}
                                      </ul>
                                    </details>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* RSI Tuning Versions */}
      <div className="arc-surface-card space-y-3 p-5" aria-label="调教版本与 RSI 晋级门">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold tracking-tight">
              调教版本与受限自改进（RSI · 共 {tuningVersions.length} 版）
            </h3>
            <p className="mt-0.5 text-xs opacity-75">
              提补丁的模型看不到留出集的题目和失败原因，只有验收时才跑。`gate.problems` 非空时禁止批准。
            </p>
          </div>
        </div>

        <ul className="space-y-3">
          {tuningVersions.map((ver) => {
            const hasProblems = Boolean(ver.gate && ver.gate.problems.length > 0);
            const isConfirming = pendingTuningConfirm?.id === ver.id ? pendingTuningConfirm.action : null;

            return (
              <li key={ver.id} className="arc-surface-subtle space-y-2.5 p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold">v{ver.id}</span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        ver.status === "active"
                          ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200"
                          : ver.status === "candidate"
                            ? "border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-200"
                            : "border-[var(--arc-border-strong)] opacity-70"
                      }`}
                    >
                      {TUNING_STATUS_LABEL[ver.status]}
                    </span>
                    {ver.scripted && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                        脚本结果，不代表质量
                      </span>
                    )}
                    <span className="font-medium">{formatPatchSummary(ver.patch)}</span>
                  </div>
                  <span className="font-mono text-[10px] opacity-60">{ver.createdAt}</span>
                </div>

                {ver.reason && <p className="opacity-80">理由：{ver.reason}</p>}

                {ver.gate && (
                  <div className="rounded-xl border border-[var(--arc-border)] bg-[var(--arc-surface)] p-3 space-y-1.5">
                    <p className="font-semibold">
                      晋级门验证（Run #{ver.gate.runId} vs 基线 #{ver.gate.baselineRunId}）· 留出集{" "}
                      {ver.gate.holdoutBefore} → {ver.gate.holdoutAfter} / {ver.gate.holdoutTotal}
                    </p>
                    {ver.gate.fixed.length > 0 && (
                      <p className="text-emerald-700 dark:text-emerald-300">
                        已修复：{ver.gate.fixed.join("、")}
                      </p>
                    )}
                    {ver.gate.problems.length > 0 && (
                      <ul className="list-disc space-y-0.5 pl-4 text-rose-700 dark:text-rose-300">
                        {ver.gate.problems.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {isConfirming ? (
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-amber-800 dark:text-amber-200">
                        确认{isConfirming === "approve" ? "批准生效" : isConfirming === "reject" ? "驳回" : "回滚到此版本"}？
                      </span>
                      <button
                        type="button"
                        onClick={() => setPendingTuningConfirm(null)}
                        className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() =>
                          void runBusy(`tuning-${ver.id}`, async () => {
                            if (isConfirming === "rollback") await onRollbackTuning(ver.id);
                            else await onDecideTuning(ver.id, isConfirming);
                            setPendingTuningConfirm(null);
                          })
                        }
                        className="arc-glass-pill-active rounded-full px-3.5 py-1 font-semibold"
                      >
                        确定
                      </button>
                    </div>
                  ) : (
                    <>
                      {ver.status === "candidate" && (
                        <>
                          <button
                            type="button"
                            onClick={() => setPendingTuningConfirm({ id: ver.id, action: "reject" })}
                            className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1 font-medium hover:bg-[var(--arc-accent-soft)]"
                          >
                            驳回
                          </button>
                          <button
                            type="button"
                            disabled={hasProblems || !ver.gate}
                            title={hasProblems ? "gate.problems 非空，禁止批准" : undefined}
                            onClick={() => setPendingTuningConfirm({ id: ver.id, action: "approve" })}
                            className="arc-glass-pill-active rounded-full px-3.5 py-1 font-semibold disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            批准生效
                          </button>
                        </>
                      )}
                      {ver.status === "inactive" && (
                        <button
                          type="button"
                          onClick={() => setPendingTuningConfirm({ id: ver.id, action: "rollback" })}
                          className="rounded-full border border-[var(--arc-border-strong)] px-3 py-1 font-medium hover:bg-[var(--arc-accent-soft)]"
                        >
                          回滚到此版本
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

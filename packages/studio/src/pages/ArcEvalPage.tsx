import { useCallback, useEffect, useState } from "react";
import { tr } from "../lib/app-language";
import type { AuthorFacingArcError } from "../lib/arc-api";
import {
  describeJudgeMode,
  evaluateArcRsiPatch,
  fetchArcEvalBundle,
  fetchArcEvalRun,
  formatEvalError,
  runArcEval,
  type ArcEvalBundle,
  type EvalJudgeMode,
  type EvalRsiEvaluateResponse,
  type EvalRunRecord,
} from "../lib/arc-eval-api";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FlaskConical,
  History,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  X,
  XCircle,
} from "lucide-react";

interface Nav {
  toDashboard: () => void;
}

const EDITABLE_FIELD_OPTIONS: ReadonlyArray<{
  readonly path: string;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly kind: "int" | "bool" | "string";
  readonly placeholder: string;
}> = [
  { path: "audit.hookGraceChapters", labelZh: "伏笔宽限章数 (0–5)", labelEn: "Hook Grace Chapters (0–5)", kind: "int", placeholder: "1" },
  { path: "retrieval.settingSearchLimit", labelZh: "设定检索条数上限 (1–12)", labelEn: "Setting Search Limit (1–12)", kind: "int", placeholder: "5" },
  { path: "prompt.promptSuffix", labelZh: "提示词附加后缀 (<=2000字)", labelEn: "Prompt Suffix (<=2000 chars)", kind: "string", placeholder: "强调角色认知边界" },
  { path: "audit.checks.persona", labelZh: "人设 / 认知审计开关", labelEn: "Persona Check", kind: "bool", placeholder: "true" },
  { path: "audit.checks.hook", labelZh: "伏笔审计开关", labelEn: "Hook Check", kind: "bool", placeholder: "true" },
  { path: "audit.checks.timeline", labelZh: "时间线审计开关", labelEn: "Timeline Check", kind: "bool", placeholder: "true" },
  { path: "audit.checks.style", labelZh: "文风审计开关", labelEn: "Style Check", kind: "bool", placeholder: "true" },
];

export function ArcEvalPage({ nav }: { readonly nav: Nav }) {
  const [bundle, setBundle] = useState<ArcEvalBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedRun, setSelectedRun] = useState<EvalRunRecord | null>(null);
  const [loadingRunId, setLoadingRunId] = useState<string | null>(null);
  const [runningEval, setRunningEval] = useState(false);
  const [judgeMode, setJudgeMode] = useState<"none" | "fake">("fake");
  const [onlyFailed, setOnlyFailed] = useState(false);

  // RSI Patch Gate form
  const [patchPath, setPatchPath] = useState("retrieval.settingSearchLimit");
  const [patchValue, setPatchValue] = useState("5");
  const [patchRationale, setPatchRationale] = useState("");
  const [evaluatingPatch, setEvaluatingPatch] = useState(false);
  const [lastGateResult, setLastGateResult] = useState<EvalRsiEvaluateResponse | null>(null);

  const [actionError, setActionError] = useState<AuthorFacingArcError | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const next = await fetchArcEvalBundle();
    setBundle(next);
    setLoading(false);

    const latestId = next.history?.runs[0]?.runId;
    if (latestId) {
      try {
        const detail = await fetchArcEvalRun(latestId);
        setSelectedRun(detail);
      } catch {
        // Keep history summary even if detail fetch fails
      }
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleRunEval = async () => {
    setActionError(null);
    setActionNotice(null);
    setRunningEval(true);
    try {
      const record = await runArcEval({ includeRegression: true, judgeMode });
      setSelectedRun(record);
      setActionNotice(
        tr(
          `评测完成：通过 ${record.run.passed}/${record.run.total}${record.regressionAdded.length ? `，新增 ${record.regressionAdded.length} 条回归样本` : ""}。`,
          `Eval complete: ${record.run.passed}/${record.run.total} passed.`,
        ),
      );
      await loadAll();
    } catch (e) {
      setActionError(formatEvalError(e));
    } finally {
      setRunningEval(false);
    }
  };

  const handleSelectRun = async (runId: string) => {
    setLoadingRunId(runId);
    setActionError(null);
    try {
      const detail = await fetchArcEvalRun(runId);
      setSelectedRun(detail);
    } catch (e) {
      setActionError(formatEvalError(e));
    } finally {
      setLoadingRunId(null);
    }
  };

  const parsePatchValue = (): unknown => {
    const meta = EDITABLE_FIELD_OPTIONS.find((f) => f.path === patchPath);
    if (meta?.kind === "int") return Number(patchValue);
    if (meta?.kind === "bool") return patchValue.trim().toLowerCase() === "true";
    return patchValue;
  };

  const handleEvaluatePatch = async (applyIfPromoted: boolean) => {
    setActionError(null);
    setActionNotice(null);
    setEvaluatingPatch(true);
    try {
      const res = await evaluateArcRsiPatch({
        patch: {
          id: `patch-${Date.now()}`,
          rationale: patchRationale.trim() || `Update ${patchPath}`,
          changes: { [patchPath]: parsePatchValue() },
        },
        judgeMode,
        applyIfPromoted,
      });
      setLastGateResult(res);
      if (res.applied) {
        setActionNotice(tr(`补丁 ${res.decision.patchId} 已通过晋级门并应用生效。`, `Patch ${res.decision.patchId} promoted and applied.`));
        await loadAll();
      } else if (res.decision.promoted) {
        setActionNotice(tr(`补丁 ${res.decision.patchId} 通过零回归晋级门（尚未应用，请作者确认后生效）。`, `Patch ${res.decision.patchId} passed promotion gate (awaiting author apply).`));
      } else {
        setActionNotice(tr(`补丁 ${res.decision.patchId} 未通过晋级门：${res.decision.reason}`, `Patch rejected by gate: ${res.decision.reason}`));
      }
    } catch (e) {
      setActionError(formatEvalError(e));
    } finally {
      setEvaluatingPatch(false);
    }
  };

  const activeJudgeInfo = describeJudgeMode(
    selectedRun?.judgeMode ?? judgeMode,
    selectedRun?.judgeName ?? (judgeMode === "fake" ? "fake-verdict-judge" : null),
  );

  const visibleResults = (selectedRun?.run.results ?? []).filter((r) => !onlyFailed || !r.pass);
  const runs = bundle?.history?.runs ?? [];
  const regressions = bundle?.regressions?.cases ?? [];
  const rsi = bundle?.rsi ?? null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-col gap-4 border-b border-border/60 pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <button
              type="button"
              onClick={nav.toDashboard}
              className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors mb-1"
            >
              <ArrowLeft size={13} />
              <span>{tr("返回作者工作台", "Back to Author Workbench")}</span>
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-serif text-3xl sm:text-4xl font-medium tracking-tight text-foreground">
                {tr("评测与 RSI 晋级门", "Eval & RSI Promotion Gate")}
              </h1>
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  bundle?.mode === "live"
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : bundle?.mode === "backend_unavailable"
                      ? "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                      : "border-border bg-secondary text-muted-foreground"
                }`}
              >
                {loading
                  ? tr("加载中…", "Loading…")
                  : bundle?.mode === "live"
                    ? tr("评测接口已接入", "Eval API Live")
                    : bundle?.mode === "backend_unavailable"
                      ? tr("评测后端接口待接入（404）", "Eval Backend Pending (404)")
                      : tr("接口异常", "API Error")}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              {tr(
                "一致性确定性断言 · 回归集零退化守卫 · 白名单 RSI 参数晋级门",
                "Deterministic consistency assertions · Zero-regression guard · Whitelisted RSI promotion gate",
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadAll()}
              aria-label={tr("刷新评测数据", "Refresh eval data")}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card text-foreground px-3 py-2 text-xs font-medium hover:bg-secondary transition-colors"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              <span>{tr("刷新", "Refresh")}</span>
            </button>
            <button
              type="button"
              data-testid="arc-run-eval-btn"
              disabled={runningEval}
              onClick={() => void handleRunEval()}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary text-primary-foreground px-4 py-2 text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {runningEval ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              <span>{runningEval ? tr("评测运行中…", "Running Eval…") : tr("运行一致性评测", "Run Consistency Eval")}</span>
            </button>
          </div>
        </div>

        {/* Judge Mode Selector & Explicit Unconfigured LLM Judge Disclosure */}
        <div className="arc-surface-card rounded-[16px] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-foreground">{tr("Judge 层状态：", "Judge Layer:")}</span>
              <span
                data-testid="arc-judge-status-badge"
                className="inline-flex items-center rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300"
              >
                {tr(activeJudgeInfo.labelZh, activeJudgeInfo.labelEn)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {tr(activeJudgeInfo.noteZh, activeJudgeInfo.noteEn)}
            </p>
          </div>

          <div role="radiogroup" aria-label={tr("选择评测 Judge 模式", "Select Judge mode")} className="flex flex-wrap items-center gap-1.5">
            {(["none", "fake"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={judgeMode === m}
                onClick={() => setJudgeMode(m)}
                className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                  judgeMode === m
                    ? "bg-foreground text-background border-foreground"
                    : "bg-background text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                {m === "none" ? tr("仅确定性断言", "Assertions Only") : tr("含替身 Judge（非 LLM）", "With Stand-in Judge")}
              </button>
            ))}
            <button
              type="button"
              disabled
              aria-disabled="true"
              title={tr("真实 LLM 语义 Judge 尚未实现，不会用替身冒充", "Real LLM Judge is not implemented yet")}
              className="rounded-full px-3 py-1 text-xs font-medium border border-dashed border-border bg-secondary/40 text-muted-foreground/60 cursor-not-allowed"
            >
              {tr("LLM 语义 Judge（未实现）", "LLM Judge (Unconfigured)")}
            </button>
          </div>
        </div>
      </section>

      {/* Error / Notice banners */}
      {(actionError || bundle?.error) && (
        <div role="alert" className="rounded-[18px] border border-destructive/40 bg-destructive/10 px-4 py-3.5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <AlertTriangle size={17} className="text-destructive shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-destructive">{(actionError ?? bundle?.error)!.title}</span>
                <span className="font-mono text-[11px] rounded-full border border-destructive/30 bg-background/70 px-2 py-0.5 text-destructive">
                  {(actionError ?? bundle?.error)!.code}
                </span>
              </div>
              <p className="text-xs text-foreground/85">{(actionError ?? bundle?.error)!.detail}</p>
            </div>
          </div>
          {actionError && (
            <button type="button" onClick={() => setActionError(null)} aria-label={tr("关闭错误", "Dismiss")} className="p-1 rounded-full text-muted-foreground hover:text-foreground">
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {actionNotice && (
        <div role="status" className="rounded-[18px] border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-800 dark:text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            <span>{actionNotice}</span>
          </div>
          <button type="button" onClick={() => setActionNotice(null)} aria-label={tr("关闭提示", "Dismiss")} className="p-1 rounded-full hover:bg-emerald-500/15">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Eval Case Results + History (8 + 4) */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section aria-labelledby="arc-eval-cases-heading" className="arc-surface-card rounded-[20px] p-5 lg:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical size={17} className="text-foreground shrink-0" />
              <div>
                <h2 id="arc-eval-cases-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
                  {tr("一致性评测明细", "Consistency Eval Results")}
                  {selectedRun && (
                    <span className="ml-2 font-mono text-xs rounded-full bg-secondary px-2 py-0.5 text-foreground">
                      {selectedRun.run.passed}/{selectedRun.run.total}
                    </span>
                  )}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {selectedRun ? `${selectedRun.runId} · ${selectedRun.at}` : tr("点击右上角运行评测或从右侧选择历史记录", "Run eval or pick a historical run")}
                </p>
              </div>
            </div>

            <button
              type="button"
              aria-pressed={onlyFailed}
              onClick={() => setOnlyFailed((v) => !v)}
              className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                onlyFailed ? "bg-foreground text-background border-foreground" : "bg-background text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              {tr("仅看失败", "Failed Only")}
            </button>
          </div>

          {visibleResults.length > 0 ? (
            <div className="space-y-2">
              {visibleResults.map((r) => (
                <div key={r.id} className="rounded-[14px] border border-border/80 bg-background/60 p-3 flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      {r.pass ? (
                        <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle size={14} className="text-destructive shrink-0" />
                      )}
                      <span className="font-mono text-sm font-medium text-foreground">{r.id}</span>
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      expected=[{r.expectedCodes.join(", ") || "∅"}] · actual=[{r.actualCodes.join(", ") || "∅"}]
                    </div>
                    {r.judge && (
                      <div className="text-[11px] text-muted-foreground">
                        judge({r.judge.score}): {r.judge.rationale}
                      </div>
                    )}
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${
                      r.pass
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-destructive/30 bg-destructive/10 text-destructive"
                    }`}
                  >
                    {r.pass ? "PASS" : "FAIL"}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-[14px] border border-dashed border-border p-6 text-center space-y-1.5">
              <div className="text-sm font-medium text-foreground">
                {selectedRun
                  ? tr("当前筛选下无失败用例", "No failed cases under current filter")
                  : bundle?.mode === "backend_unavailable"
                    ? tr("评测后端接口尚未挂载（404）", "Eval backend routes not mounted yet (404)")
                    : tr("尚无评测运行记录", "No eval runs yet")}
              </div>
              <p className="text-xs text-muted-foreground">
                {tr("运行一致性评测后，13+ 条内置断言用例及回归集结果将展示在此处。", "Run consistency eval to inspect all built-in and regression cases here.")}
              </p>
            </div>
          )}
        </section>

        {/* History */}
        <section aria-labelledby="arc-eval-history-heading" className="arc-surface-card rounded-[20px] p-5 lg:col-span-4 space-y-3">
          <div className="flex items-center gap-2">
            <History size={16} className="text-foreground" />
            <h2 id="arc-eval-history-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
              {tr("评测历史", "Run History")} ({runs.length})
            </h2>
          </div>

          {runs.length > 0 ? (
            <div className="space-y-2">
              {runs.map((item) => {
                const active = selectedRun?.runId === item.runId;
                return (
                  <button
                    key={item.runId}
                    type="button"
                    onClick={() => void handleSelectRun(item.runId)}
                    className={`w-full rounded-[14px] border p-3 text-left transition-colors ${
                      active ? "border-foreground bg-secondary/60" : "border-border/80 bg-background/60 hover:border-foreground/30"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium text-foreground truncate">{item.runId}</span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                        {loadingRunId === item.runId ? "…" : `${item.passed}/${item.total}`}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{item.judgeMode === "fake" ? tr("替身 Judge", "Fake Judge") : item.judgeMode === "llm" ? "LLM Judge" : tr("仅断言", "Assertions")}</span>
                      <span>{item.at.slice(0, 19).replace("T", " ")}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="rounded-[14px] border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
              {tr("暂无历史评测记录。", "No historical eval runs yet.")}
            </div>
          )}
        </section>
      </div>

      {/* Regression Set + RSI Promotion Gate */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Regression Set */}
        <section aria-labelledby="arc-regression-heading" className="arc-surface-card rounded-[20px] p-5 lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert size={16} className="text-foreground" />
              <h2 id="arc-regression-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
                {tr("回归集守卫", "Regression Set")} ({regressions.length})
              </h2>
            </div>
            <span className="text-[11px] font-mono text-muted-foreground truncate max-w-[160px]">
              {bundle?.regressions?.path ?? "regression.json"}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {tr("历史失败用例自动沉淀于此；RSI 候选补丁必须在 evalSet ∪ regressionSet 上零回归才可晋级。", "Failing cases accumulate here; RSI patches must show zero regressions across evalSet ∪ regressionSet.")}
          </p>

          {regressions.length > 0 ? (
            <div className="space-y-2">
              {regressions.map((c) => (
                <div key={c.id} className="rounded-[12px] border border-border/80 bg-background/60 p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-foreground">{c.id}</span>
                    <span className="font-mono text-[10.5px] text-muted-foreground">[{c.expectedCodes.join(", ") || "∅"}]</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{c.description}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-[14px] border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
              {tr("当前回归集为空（尚无失败沉淀样本）。", "Regression set is currently empty.")}
            </div>
          )}
        </section>

        {/* RSI Promotion Gate */}
        <section aria-labelledby="arc-rsi-heading" className="arc-surface-card rounded-[20px] p-5 lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal size={16} className="text-foreground" />
              <div>
                <h2 id="arc-rsi-heading" className="font-sans text-base font-semibold text-foreground tracking-normal">
                  {tr("RSI 晋级门与白名单调优", "RSI Promotion Gate")}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {tr("仅允许调整白名单 7 个参数；断言代码、真相 Schema 与落盘路径永久锁定", "Only 7 whitelisted fields are tunable; assertions, truth schema & commit path are locked")}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              <Lock size={11} />
              <span>{tr("核心安全面已锁定", "Core Surfaces Locked")}</span>
            </span>
          </div>

          {rsi && (
            <div className="rounded-[14px] border border-border/80 bg-background/60 p-3.5 text-xs font-mono grid sm:grid-cols-2 gap-2">
              <div>hookGraceChapters: <strong>{rsi.activeConfig.audit.hookGraceChapters}</strong></div>
              <div>settingSearchLimit: <strong>{rsi.activeConfig.retrieval.settingSearchLimit}</strong></div>
              <div>checks.persona/hook: <strong>{String(rsi.activeConfig.audit.checks.persona)} / {String(rsi.activeConfig.audit.checks.hook)}</strong></div>
              <div>checks.timeline/style: <strong>{String(rsi.activeConfig.audit.checks.timeline)} / {String(rsi.activeConfig.audit.checks.style)}</strong></div>
            </div>
          )}

          {/* Candidate Patch Dry-Run Form */}
          <div className="rounded-[14px] border border-border bg-background/50 p-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground font-medium">{tr("白名单参数路径", "Whitelisted Field")}</span>
                <select
                  value={patchPath}
                  onChange={(e) => setPatchPath(e.target.value)}
                  className="w-full rounded-[12px] border border-border bg-card px-3 py-2 text-xs text-foreground"
                >
                  {EDITABLE_FIELD_OPTIONS.map((opt) => (
                    <option key={opt.path} value={opt.path}>
                      {tr(opt.labelZh, opt.labelEn)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground font-medium">{tr("候选值", "Candidate Value")}</span>
                <input
                  type="text"
                  value={patchValue}
                  onChange={(e) => setPatchValue(e.target.value)}
                  placeholder={EDITABLE_FIELD_OPTIONS.find((f) => f.path === patchPath)?.placeholder}
                  className="w-full rounded-[12px] border border-border bg-card px-3 py-2 text-xs font-mono text-foreground"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-muted-foreground font-medium">{tr("调优理由", "Rationale")}</span>
              <input
                type="text"
                value={patchRationale}
                onChange={(e) => setPatchRationale(e.target.value)}
                placeholder={tr("说明为何调整该参数，便于审计留痕", "Explain why this tuning patch is proposed")}
                className="w-full rounded-[12px] border border-border bg-card px-3 py-2 text-xs text-foreground"
              />
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={evaluatingPatch}
                onClick={() => void handleEvaluatePatch(false)}
                className="inline-flex items-center gap-1.5 rounded-full bg-foreground text-background px-4 py-1.5 text-xs font-medium hover:opacity-90 disabled:opacity-50"
              >
                {evaluatingPatch ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                <span>{tr("试跑晋级门", "Evaluate Patch")}</span>
              </button>

              {lastGateResult?.decision.promoted && !lastGateResult.applied && (
                <button
                  type="button"
                  disabled={evaluatingPatch}
                  onClick={() => void handleEvaluatePatch(true)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary text-primary-foreground px-4 py-1.5 text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                >
                  <CheckCircle2 size={13} />
                  <span>{tr("作者确认并应用配置", "Author Confirm & Apply")}</span>
                </button>
              )}
            </div>

            {lastGateResult && (
              <div
                className={`rounded-[12px] border p-3 text-xs space-y-1 ${
                  lastGateResult.decision.promoted
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
                    : "border-destructive/35 bg-destructive/10 text-destructive"
                }`}
              >
                <div className="font-semibold">
                  {lastGateResult.decision.promoted ? tr("晋级门通过", "Promotion Gate Passed") : tr("晋级门拦截", "Promotion Gate Blocked")} · {lastGateResult.decision.reason}
                </div>
                {lastGateResult.decision.regressions.length > 0 && (
                  <div className="font-mono text-[11px]">
                    regressions: {lastGateResult.decision.regressions.join(", ")}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

import { fetchJson } from "../hooks/use-api";
import { toArcApiError, type ArcFetchDeps, type AuthorFacingArcError } from "./arc-api";
import { tr } from "./app-language";

// ── Eval & RSI Contract Types (per docs/arc/EVAL_PANEL_PLAN.md) ──

export type EvalJudgeMode = "none" | "fake" | "llm";

export interface EvalJudgeVerdict {
  readonly pass: boolean;
  readonly score: number;
  readonly rationale: string;
}

export interface EvalCaseResult {
  readonly id: string;
  readonly pass: boolean;
  readonly assertionPass: boolean;
  readonly expectedCodes: ReadonlyArray<string>;
  readonly actualCodes: ReadonlyArray<string>;
  readonly judge?: EvalJudgeVerdict;
}

export interface EvalRun {
  readonly total: number;
  readonly passed: number;
  readonly failed: ReadonlyArray<string>;
  readonly results: ReadonlyArray<EvalCaseResult>;
}

export interface EvalRunSummary {
  readonly runId: string;
  readonly at: string;
  readonly judgeMode: EvalJudgeMode;
  readonly judgeName: string | null;
  readonly total: number;
  readonly passed: number;
  readonly failed: ReadonlyArray<string>;
  readonly regressionAdded: ReadonlyArray<string>;
}

export interface EvalRunRecord {
  readonly runId: string;
  readonly at: string;
  readonly judgeMode: EvalJudgeMode;
  readonly judgeName: string | null;
  readonly run: EvalRun;
  readonly regressionAdded: ReadonlyArray<string>;
}

export interface EvalHistoryResponse {
  readonly runs: ReadonlyArray<EvalRunSummary>;
}

export interface EvalRegressionCaseSummary {
  readonly id: string;
  readonly description: string;
  readonly expectedCodes: ReadonlyArray<string>;
  readonly chapter?: number;
}

export interface EvalRegressionsResponse {
  readonly path?: string;
  readonly count: number;
  readonly cases: ReadonlyArray<EvalRegressionCaseSummary>;
}

export interface ArcTunableConfig {
  readonly audit: {
    readonly checks: {
      readonly persona: boolean;
      readonly hook: boolean;
      readonly timeline: boolean;
      readonly style: boolean;
    };
    readonly hookGraceChapters: number;
  };
  readonly retrieval: { readonly settingSearchLimit: number };
  readonly prompt: { readonly promptSuffix: string };
}

export interface ArcPatch {
  readonly id: string;
  readonly rationale: string;
  readonly changes: Readonly<Record<string, unknown>>;
}

export interface PromotionDecision {
  readonly patchId: string;
  readonly promoted: boolean;
  readonly reason: string;
  readonly baseline: EvalRun;
  readonly candidate?: EvalRun;
  readonly regressions: ReadonlyArray<string>;
  readonly config: ArcTunableConfig;
}

export interface PromotionDecisionRecord extends PromotionDecision {
  readonly at?: string;
  readonly applied?: boolean;
  readonly judgeMode?: EvalJudgeMode;
  readonly judgeName?: string | null;
}

export interface EvalRsiStateResponse {
  readonly activeConfig: ArcTunableConfig;
  readonly editableFields: ReadonlyArray<string>;
  readonly lockedSurfaces: ReadonlyArray<string>;
  readonly decisions: ReadonlyArray<PromotionDecisionRecord>;
}

export interface EvalRsiEvaluateRequest {
  readonly patch: ArcPatch;
  readonly judgeMode?: "none" | "fake";
  readonly applyIfPromoted?: boolean;
}

export interface EvalRsiEvaluateResponse {
  readonly decision: PromotionDecision;
  readonly applied: boolean;
  readonly judgeMode: EvalJudgeMode;
  readonly judgeName: string | null;
}

export interface JudgeModePresentation {
  readonly mode: EvalJudgeMode;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly noteZh: string;
  readonly noteEn: string;
  readonly isRealLlm: boolean;
}

export function describeJudgeMode(
  judgeMode: EvalJudgeMode,
  judgeName?: string | null,
): JudgeModePresentation {
  if (judgeMode === "llm") {
    const name = judgeName || "llm-judge";
    return {
      mode: "llm",
      labelZh: `LLM 语义 Judge（${name}）`,
      labelEn: `LLM Semantic Judge (${name})`,
      noteZh: "已启用真实大模型语义评审层。",
      noteEn: "Real LLM semantic judge layer enabled.",
      isRealLlm: true,
    };
  }
  if (judgeMode === "fake") {
    const name = judgeName || "fake-verdict-judge";
    return {
      mode: "fake",
      labelZh: `替身 Judge（${name} · 非 LLM）`,
      labelEn: `Stand-in Judge (${name} · Not LLM)`,
      noteZh: "当前仅运行确定性替身 Judge（校验 verdict 阻塞性），真实 LLM Judge 尚未接入。",
      noteEn: "Deterministic stand-in judge only; real LLM judge is not configured yet.",
      isRealLlm: false,
    };
  }
  return {
    mode: "none",
    labelZh: "仅确定性断言层（无 Judge）",
    labelEn: "Deterministic Assertions Only (No Judge)",
    noteZh: "未启用 Judge 层，仅校验确定性审计码集合严格匹配。",
    noteEn: "Judge layer disabled; only deterministic audit code assertions ran.",
    isRealLlm: false,
  };
}

export function formatEvalError(error: unknown): AuthorFacingArcError {
  const err = toArcApiError(error);
  switch (err.code) {
    case "ARC_JUDGE_NOT_IMPLEMENTED":
      return {
        code: err.code,
        title: tr("真实 LLM Judge 尚未实现", "Real LLM Judge Not Implemented"),
        detail: tr(
          "当前仅支持确定性断言层或替身 Judge（fake-verdict-judge），真实 LLM Judge 待后续接入。",
          "Only deterministic assertions or stand-in fakeJudge are available; real LLM judge is pending.",
        ),
      };
    case "ARC_PATCH_LOCKED":
      return {
        code: err.code,
        title: tr("补丁触碰了锁定安全面", "Patch Touched Locked Surface"),
        detail: tr(
          `RSI 仅允许修改白名单配置面，断言代码、真相 Schema 与落盘路径永久锁定。（${err.message}）`,
          `RSI patches may only modify whitelisted config fields; locked surfaces cannot be altered. (${err.message})`,
        ),
      };
    case "ARC_PATCH_INVALID":
      return {
        code: err.code,
        title: tr("补丁参数值不合法", "Invalid Patch Value"),
        detail: err.message,
      };
    default:
      return {
        code: err.code,
        title: tr("评测 / RSI 请求失败", "Eval / RSI Request Failed"),
        detail: err.message,
      };
  }
}

// ── Fetch Client Functions ──

async function evalRequest<T>(path: string, init: RequestInit = {}, deps?: ArcFetchDeps): Promise<T> {
  try {
    return await fetchJson<T>(path, init, deps);
  } catch (error) {
    throw toArcApiError(error);
  }
}

export function runArcEval(
  body: { readonly includeRegression?: boolean; readonly judgeMode?: EvalJudgeMode } = {},
  deps?: ArcFetchDeps,
): Promise<EvalRunRecord> {
  return evalRequest<EvalRunRecord>(
    "/arc/eval/run",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ includeRegression: true, judgeMode: "fake", ...body }),
    },
    deps,
  );
}

export function fetchArcEvalHistory(limit = 20, deps?: ArcFetchDeps): Promise<EvalHistoryResponse> {
  return evalRequest<EvalHistoryResponse>(`/arc/eval/history?limit=${limit}`, {}, deps);
}

export function fetchArcEvalRun(runId: string, deps?: ArcFetchDeps): Promise<EvalRunRecord> {
  return evalRequest<EvalRunRecord>(`/arc/eval/runs/${encodeURIComponent(runId)}`, {}, deps);
}

export function fetchArcRegressions(deps?: ArcFetchDeps): Promise<EvalRegressionsResponse> {
  return evalRequest<EvalRegressionsResponse>("/arc/eval/regressions", {}, deps);
}

export function fetchArcRsiState(deps?: ArcFetchDeps): Promise<EvalRsiStateResponse> {
  return evalRequest<EvalRsiStateResponse>("/arc/eval/rsi", {}, deps);
}

export function evaluateArcRsiPatch(
  body: EvalRsiEvaluateRequest,
  deps?: ArcFetchDeps,
): Promise<EvalRsiEvaluateResponse> {
  return evalRequest<EvalRsiEvaluateResponse>(
    "/arc/eval/rsi/evaluate",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    deps,
  );
}

export interface ArcEvalBundle {
  readonly mode: "live" | "backend_unavailable" | "error";
  readonly history: EvalHistoryResponse | null;
  readonly regressions: EvalRegressionsResponse | null;
  readonly rsi: EvalRsiStateResponse | null;
  readonly error: AuthorFacingArcError | null;
}

export async function fetchArcEvalBundle(deps?: ArcFetchDeps): Promise<ArcEvalBundle> {
  const [histRes, regRes, rsiRes] = await Promise.allSettled([
    fetchArcEvalHistory(20, deps),
    fetchArcRegressions(deps),
    fetchArcRsiState(deps),
  ]);

  const history = histRes.status === "fulfilled" ? histRes.value : null;
  const regressions = regRes.status === "fulfilled" ? regRes.value : null;
  const rsi = rsiRes.status === "fulfilled" ? rsiRes.value : null;

  if (history || regressions || rsi) {
    return { mode: "live", history, regressions, rsi, error: null };
  }

  const errors = [histRes, regRes, rsiRes]
    .filter((r): r is PromiseRejectedResult => r.status === "rejected")
    .map((r) => toArcApiError(r.reason));

  if (errors.every((e) => e.status === 404)) {
    return { mode: "backend_unavailable", history: null, regressions: null, rsi: null, error: null };
  }

  return {
    mode: "error",
    history: null,
    regressions: null,
    rsi: null,
    error: errors[0] ? formatEvalError(errors[0]) : null,
  };
}

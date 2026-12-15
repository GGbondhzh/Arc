import { ArcError } from "../hash.js";
import { DEFAULT_AUDIT_CONFIG, type AuditConfig } from "../audit.js";
import type { ConsistencyCase } from "./cases.js";
import { runConsistencyEval, type ArcJudge, type EvalRun } from "./consistency.js";

/**
 * Minimal RSI loop: a patch may only touch the editable surface (audit tuning,
 * retrieval limit, prompt suffix). Assertion code, truth schema and the commit
 * path are locked. A patch is promoted only if, on eval set ∪ regression set,
 * no case that passed under the baseline fails under the candidate, and the
 * total pass count does not drop.
 */

export interface ArcTunableConfig {
  readonly audit: AuditConfig;
  readonly retrieval: { readonly settingSearchLimit: number };
  readonly prompt: { readonly promptSuffix: string };
}

export const DEFAULT_TUNABLE_CONFIG: ArcTunableConfig = {
  audit: DEFAULT_AUDIT_CONFIG,
  retrieval: { settingSearchLimit: 3 },
  prompt: { promptSuffix: "" },
};

export interface ArcPatch {
  readonly id: string;
  readonly rationale: string;
  /** Dotted paths into ArcTunableConfig, e.g. "audit.hookGraceChapters". */
  readonly changes: Readonly<Record<string, unknown>>;
}

const EDITABLE: Readonly<Record<string, (v: unknown) => boolean>> = {
  "audit.hookGraceChapters": (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 5,
  "audit.checks.persona": (v) => typeof v === "boolean",
  "audit.checks.hook": (v) => typeof v === "boolean",
  "audit.checks.timeline": (v) => typeof v === "boolean",
  "audit.checks.style": (v) => typeof v === "boolean",
  "retrieval.settingSearchLimit": (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 12,
  "prompt.promptSuffix": (v) => typeof v === "string" && v.length <= 2000,
};

/** Dotted paths a patch may change (the RSI editable surface). */
export function editablePatchPaths(): string[] {
  return Object.keys(EDITABLE);
}

/** Human-readable list of surfaces no patch may touch. */
export const LOCKED_SURFACES: ReadonlyArray<string> = [
  "断言代码与严重度映射（arc/audit.ts）",
  "真相文件 schema 与 ops（arc/truth.ts）",
  "落盘守卫 persistTruth 与提案状态机（arc/truth.ts、arc/proposal.ts）",
  "评测样例本身（arc/eval/cases.ts）",
];

export function applyPatch(config: ArcTunableConfig, patch: ArcPatch): ArcTunableConfig {
  const next = structuredClone(config) as unknown as Record<string, unknown>;
  for (const [path, value] of Object.entries(patch.changes)) {
    const validate = EDITABLE[path];
    if (!validate) throw new ArcError("ARC_PATCH_LOCKED", `Patch "${patch.id}" touches locked surface "${path}"`);
    if (!validate(value)) throw new ArcError("ARC_PATCH_INVALID", `Patch "${patch.id}" sets invalid value for "${path}"`);
    const keys = path.split(".");
    let node = next;
    for (const key of keys.slice(0, -1)) node = node[key] as Record<string, unknown>;
    node[keys[keys.length - 1]!] = value;
  }
  return next as unknown as ArcTunableConfig;
}

export interface PromotionDecision {
  readonly patchId: string;
  readonly promoted: boolean;
  readonly reason: string;
  readonly baseline: EvalRun;
  readonly candidate?: EvalRun;
  /** Case ids that passed under the baseline but fail under the candidate. */
  readonly regressions: ReadonlyArray<string>;
  readonly config: ArcTunableConfig;
}

export async function evaluatePatch(
  baselineConfig: ArcTunableConfig,
  patch: ArcPatch,
  evalSet: ReadonlyArray<ConsistencyCase>,
  regressionSet: ReadonlyArray<ConsistencyCase>,
  options: { readonly judge?: ArcJudge } = {},
): Promise<PromotionDecision> {
  const byId = new Map<string, ConsistencyCase>();
  for (const c of [...evalSet, ...regressionSet]) byId.set(c.id, c);
  const suite = [...byId.values()];
  const judge = options.judge ? { judge: options.judge } : {};
  const baseline = await runConsistencyEval(suite, { auditConfig: baselineConfig.audit, ...judge });
  let candidateConfig: ArcTunableConfig;
  try {
    candidateConfig = applyPatch(baselineConfig, patch);
  } catch (error) {
    return { patchId: patch.id, promoted: false, reason: (error as Error).message, baseline, regressions: [], config: baselineConfig };
  }
  const candidate = await runConsistencyEval(suite, { auditConfig: candidateConfig.audit, ...judge });
  const failedNow = new Set(candidate.failed);
  const regressions = baseline.results.filter((r) => r.pass && failedNow.has(r.id)).map((r) => r.id);
  if (regressions.length) {
    return { patchId: patch.id, promoted: false, reason: `regression on ${regressions.join(", ")}`, baseline, candidate, regressions, config: baselineConfig };
  }
  if (candidate.passed < baseline.passed) {
    return { patchId: patch.id, promoted: false, reason: "pass count dropped", baseline, candidate, regressions, config: baselineConfig };
  }
  return {
    patchId: patch.id, promoted: true,
    reason: `no regression; ${baseline.passed}/${baseline.total} → ${candidate.passed}/${candidate.total}`,
    baseline, candidate, regressions, config: candidateConfig,
  };
}

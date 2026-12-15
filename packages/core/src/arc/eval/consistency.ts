import { readJsonFile, writeJsonFile } from "../hash.js";
import { DEFAULT_AUDIT_CONFIG, auditDraftDeterministic, type AuditConfig, type AuditReport } from "../audit.js";
import type { ConsistencyCase } from "./cases.js";

/**
 * Two-layer evaluation:
 *  1. deterministic assertion layer — audit codes must equal the expected set;
 *  2. optional LLM judge layer — injected; a fake in tests. A case passes only
 *     when every enabled layer passes. No layer is invented when absent.
 */

export interface JudgeVerdict {
  readonly pass: boolean;
  readonly score: number;
  readonly rationale: string;
}

export interface ArcJudge {
  readonly name: string;
  judge(testCase: ConsistencyCase, report: AuditReport): Promise<JudgeVerdict>;
}

export interface CaseResult {
  readonly id: string;
  readonly pass: boolean;
  readonly assertionPass: boolean;
  readonly expectedCodes: ReadonlyArray<string>;
  readonly actualCodes: ReadonlyArray<string>;
  readonly judge?: JudgeVerdict;
}

export interface EvalRun {
  readonly total: number;
  readonly passed: number;
  readonly failed: ReadonlyArray<string>;
  readonly results: ReadonlyArray<CaseResult>;
}

function sameSet(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((x) => right.has(x));
}

export async function runConsistencyEval(
  cases: ReadonlyArray<ConsistencyCase>,
  options: { readonly auditConfig?: AuditConfig; readonly judge?: ArcJudge } = {},
): Promise<EvalRun> {
  const results: CaseResult[] = [];
  for (const c of cases) {
    const report = auditDraftDeterministic(c.draft, c.truth, c.style, options.auditConfig ?? DEFAULT_AUDIT_CONFIG);
    const actualCodes = [...new Set(report.issues.map((i) => i.code))].sort();
    const assertionPass = sameSet(actualCodes, c.expectedCodes);
    const judge = options.judge ? await options.judge.judge(c, report) : undefined;
    results.push({
      id: c.id, assertionPass, pass: assertionPass && (judge ? judge.pass : true),
      expectedCodes: [...c.expectedCodes].sort(), actualCodes, ...(judge ? { judge } : {}),
    });
  }
  const failed = results.filter((r) => !r.pass).map((r) => r.id);
  return { total: results.length, passed: results.length - failed.length, failed, results };
}

/** Append failing cases to the regression set file (deduplicated by id). Returns ids added. */
export async function recordRegressions(path: string, cases: ReadonlyArray<ConsistencyCase>, run: EvalRun): Promise<string[]> {
  const existing = (await readJsonFile<{ cases: ConsistencyCase[] }>(path))?.cases ?? [];
  const known = new Set(existing.map((c) => c.id));
  const added = cases.filter((c) => run.failed.includes(c.id) && !known.has(c.id));
  if (added.length || existing.length === 0) await writeJsonFile(path, { cases: [...existing, ...added] });
  return added.map((c) => c.id);
}

export async function loadRegressionSet(path: string): Promise<ConsistencyCase[]> {
  return (await readJsonFile<{ cases: ConsistencyCase[] }>(path))?.cases ?? [];
}

/** A deterministic stand-in judge: passes when the report's verdict matches whether issues were expected. */
export const fakeJudge: ArcJudge = {
  name: "fake-verdict-judge",
  async judge(testCase, report) {
    const expectBlocking = testCase.expectedCodes.some((code) => code !== "banned_word" && code !== "sentence_too_long");
    const pass = (report.verdict === "needs_author") === expectBlocking;
    return { pass, score: pass ? 1 : 0, rationale: `verdict=${report.verdict}, expectedBlocking=${expectBlocking}` };
  },
};

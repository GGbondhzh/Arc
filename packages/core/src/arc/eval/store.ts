import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ArcError, readJsonFile, writeJsonFile } from "../hash.js";
import { DEFAULT_TUNABLE_CONFIG, type ArcPatch, type ArcTunableConfig, type PromotionDecision } from "./rsi.js";
import type { EvalRun } from "./consistency.js";
import type { TokenUsage } from "../trace.js";

/**
 * Project-level eval persistence under `<projectRoot>/.inkos/arc-eval/`:
 *   regression.json              { cases: ConsistencyCase[] }
 *   runs/index.json              newest-first run summaries (capped)
 *   runs/<runId>.json            full run record
 *   rsi-state.json               { activeConfig, decisions[] }
 */

export type JudgeMode = "none" | "fake" | "llm";

export interface EvalRunRecord {
  readonly runId: string;
  readonly at: string;
  readonly judgeMode: JudgeMode;
  readonly judgeName: string | null;
  readonly includeRegression: boolean;
  readonly judgeUsage?: TokenUsage;
  readonly run: EvalRun;
  readonly regressionAdded: ReadonlyArray<string>;
}

export interface EvalRunSummary {
  readonly runId: string;
  readonly at: string;
  readonly judgeMode: JudgeMode;
  readonly judgeName: string | null;
  readonly total: number;
  readonly passed: number;
  readonly failed: ReadonlyArray<string>;
  readonly judgeErrors: ReadonlyArray<string>;
  readonly regressionAdded: ReadonlyArray<string>;
}

export interface PromotionDecisionRecord {
  readonly id: string;
  readonly at: string;
  readonly patch: ArcPatch;
  readonly judgeMode: JudgeMode;
  readonly promoted: boolean;
  readonly applied: boolean;
  readonly reason: string;
  readonly regressions: ReadonlyArray<string>;
  readonly baseline: { readonly passed: number; readonly total: number };
  readonly candidate: { readonly passed: number; readonly total: number } | null;
}

export interface RsiState {
  readonly activeConfig: ArcTunableConfig;
  readonly decisions: ReadonlyArray<PromotionDecisionRecord>;
}

const RUN_ID = /^run-\d{14}-[0-9a-f]{6}$/;
const MAX_INDEX = 200;
const MAX_DECISIONS = 200;

export class ArcEvalStore {
  readonly dir: string;
  constructor(projectRoot: string, private readonly now: () => Date = () => new Date()) {
    this.dir = join(projectRoot, ".inkos", "arc-eval");
  }

  get regressionPath(): string { return join(this.dir, "regression.json"); }
  private get indexPath(): string { return join(this.dir, "runs", "index.json"); }
  private get statePath(): string { return join(this.dir, "rsi-state.json"); }

  newRunId(): string {
    const stamp = this.now().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
    return `run-${stamp}-${randomBytes(3).toString("hex")}`;
  }

  static isRunId(id: string): boolean { return RUN_ID.test(id); }

  async saveRun(record: EvalRunRecord): Promise<void> {
    if (!ArcEvalStore.isRunId(record.runId)) throw new ArcError("ARC_INVALID_REQUEST", `Invalid run id ${record.runId}`);
    await writeJsonFile(join(this.dir, "runs", `${record.runId}.json`), record);
    const summary: EvalRunSummary = {
      runId: record.runId, at: record.at, judgeMode: record.judgeMode, judgeName: record.judgeName,
      total: record.run.total, passed: record.run.passed, failed: record.run.failed,
      judgeErrors: record.run.judgeErrors ?? [], regressionAdded: record.regressionAdded,
    };
    const index = (await readJsonFile<EvalRunSummary[]>(this.indexPath)) ?? [];
    await writeJsonFile(this.indexPath, [summary, ...index.filter((s) => s.runId !== record.runId)].slice(0, MAX_INDEX));
  }

  async listRuns(limit = 20): Promise<EvalRunSummary[]> {
    return ((await readJsonFile<EvalRunSummary[]>(this.indexPath)) ?? []).slice(0, Math.max(1, Math.min(limit, MAX_INDEX)));
  }

  async getRun(runId: string): Promise<EvalRunRecord> {
    if (!ArcEvalStore.isRunId(runId)) throw new ArcError("ARC_INVALID_REQUEST", `Invalid run id ${runId}`);
    const record = await readJsonFile<EvalRunRecord>(join(this.dir, "runs", `${runId}.json`));
    if (!record) throw new ArcError("ARC_EVAL_RUN_MISSING", `No eval run ${runId}`, { runId });
    return record;
  }

  async loadRsiState(): Promise<RsiState> {
    return (await readJsonFile<RsiState>(this.statePath)) ?? { activeConfig: DEFAULT_TUNABLE_CONFIG, decisions: [] };
  }

  /** Record a promotion decision; only when `apply` is true (and it was promoted) does the active config change. */
  async recordDecision(patch: ArcPatch, judgeMode: JudgeMode, decision: PromotionDecision, apply: boolean): Promise<{ record: PromotionDecisionRecord; state: RsiState }> {
    const state = await this.loadRsiState();
    const applied = apply && decision.promoted;
    const record: PromotionDecisionRecord = {
      id: `dec-${this.now().getTime()}-${randomBytes(2).toString("hex")}`, at: this.now().toISOString(), patch, judgeMode,
      promoted: decision.promoted, applied, reason: decision.reason, regressions: decision.regressions,
      baseline: { passed: decision.baseline.passed, total: decision.baseline.total },
      candidate: decision.candidate ? { passed: decision.candidate.passed, total: decision.candidate.total } : null,
    };
    const next: RsiState = {
      activeConfig: applied ? decision.config : state.activeConfig,
      decisions: [record, ...state.decisions].slice(0, MAX_DECISIONS),
    };
    await writeJsonFile(this.statePath, next);
    return { record, state: next };
  }
}

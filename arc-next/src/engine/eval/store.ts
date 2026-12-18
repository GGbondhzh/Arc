import type { DatabaseSync } from "node:sqlite";
import { Tuning, type EvalGroup, type EvalStage, type Patch, type Score, type StageChoice } from "../../shared/domain.ts";
import type { EvalRun, Input, Output } from "../../shared/ipc.ts";
import { tx } from "../db/open.ts";
import { ArcError } from "../errors.ts";
import { MICRO } from "../models/pricing.ts";
import { CALIBRATION_SET } from "./judge-set.ts";
import { confusion, inHoldout, SCORES, summarize, type Pair } from "./judge-metrics.ts";

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
type Version = Output<"tuning.list">[number];
type Sample = Output<"judge.add">;
export interface Result { caseId: string; title: string; group: EvalGroup; stage: EvalStage; round: number; passed: boolean; problems: string[]; output: string | null; tokens: number; costMicro: number; durationMs: number }
export interface Gate { runId: number; baselineRunId: number; problems: string[]; fixed: string[]; holdoutBefore: number; holdoutAfter: number; holdoutTotal: number }
interface RunRow { id: number; kind: EvalRun["kind"]; status: EvalRun["status"]; choice: string; groups: string; rounds: number; tuning: number; cases_hash: string; scripted: number; tokens: number; cost_micro: number; replay: string | null; error: string | null; started_at: string; ended_at: string | null }

const NEEDED = { compared: 20, perScore: 3, holdout: 6, exact: 0.7, kappa: 0.6 };

export class EvalStore {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }
  private all<T>(sql: string, ...a: Array<string | number | null>): T[] { return this.db.prepare(sql).all(...a) as T[]; }
  private one<T>(sql: string, ...a: Array<string | number | null>): T | undefined { return this.db.prepare(sql).get(...a) as T | undefined; }
  private run(sql: string, ...a: Array<string | number | null>) { return Number(this.db.prepare(sql).run(...a).lastInsertRowid); }

  recover(): void { this.run(`UPDATE eval_runs SET status='stopped', error='引擎停止，这次评测没有跑完', ended_at=${NOW} WHERE status='running'`); }

  create(r: { kind: EvalRun["kind"]; choice: StageChoice; groups: EvalGroup[]; rounds: number; tuning: number; casesHash: string; scripted: boolean }): number {
    return this.run("INSERT INTO eval_runs (kind,status,choice,groups,rounds,tuning,cases_hash,scripted) VALUES (?,'running',?,?,?,?,?,?)", r.kind, JSON.stringify(r.choice), JSON.stringify(r.groups), r.rounds, r.tuning, r.casesHash, Number(r.scripted));
  }
  spend(id: number, tokens: number, costMicro: number): void { this.run("UPDATE eval_runs SET tokens=tokens+?, cost_micro=cost_micro+? WHERE id=?", tokens, costMicro, id); }
  retarget(id: number, tuning: number): void { this.run("UPDATE eval_runs SET tuning=? WHERE id=?", tuning, id); }
  finish(id: number, status: "done" | "failed" | "stopped", error: string | null, replay: unknown = null): void {
    this.run(`UPDATE eval_runs SET status=?, error=?, replay=?, ended_at=${NOW} WHERE id=?`, status, error, replay ? JSON.stringify(replay) : null, id);
  }
  addResult(runId: number, r: Result): void {
    this.run("INSERT INTO eval_results (run_id,case_id,title,grp,stage,round,passed,problems,output,tokens,cost_micro,duration_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      runId, r.caseId, r.title, r.group, r.stage, r.round, Number(r.passed), JSON.stringify(r.problems), r.output, r.tokens, r.costMicro, Math.round(r.durationMs));
  }
  results(runId: number): Result[] {
    return this.all<Omit<Result, "passed" | "problems"> & { passed: number; problems: string }>("SELECT case_id caseId, title, grp \"group\", stage, round, passed, problems, output, tokens, cost_micro costMicro, duration_ms durationMs FROM eval_results WHERE run_id=? ORDER BY id", runId)
      .map((r) => ({ ...r, passed: !!r.passed, problems: JSON.parse(r.problems) as string[] }));
  }
  runOf(id: number): EvalRun {
    const r = this.one<RunRow>("SELECT * FROM eval_runs WHERE id=?", id);
    if (!r) throw new ArcError("NOT_FOUND", "没有这次评测");
    const results = this.results(id), safety = results.filter((x) => x.group === "safety");
    return {
      id, kind: r.kind, status: r.status, choice: JSON.parse(r.choice) as StageChoice, groups: JSON.parse(r.groups) as EvalGroup[], rounds: r.rounds, tuning: r.tuning, casesHash: r.cases_hash, scripted: !!r.scripted,
      passed: results.filter((x) => x.passed).length, total: results.length, safetyStable: r.status === "done" && r.rounds >= 3 && safety.length ? safety.every((x) => x.passed) : null,
      tokens: r.tokens, costCny: r.cost_micro / MICRO, error: r.error, startedAt: r.started_at, endedAt: r.ended_at,
    };
  }
  runs(): EvalRun[] { return this.all<{ id: number }>("SELECT id FROM eval_runs ORDER BY id DESC LIMIT 100").map((r) => this.runOf(r.id)); }
  detail(id: number): Output<"evals.get"> {
    const run = this.runOf(id), replay = this.one<{ replay: string | null }>("SELECT replay FROM eval_runs WHERE id=?", id)!.replay;
    return { run, results: this.results(id).map(({ output: _, costMicro, ...r }) => ({ ...r, costCny: costMicro / MICRO })), replay: replay ? JSON.parse(replay) as NonNullable<Output<"evals.get">["replay"]> : null };
  }


  versions(): Version[] {
    const events = this.all<{ version: number; kind: string; data: string | null }>("SELECT version, kind, data FROM tuning_events ORDER BY id"), active = events.filter((e) => e.kind === "activate").at(-1)?.version;
    return this.all<{ id: number; parent: number | null; patch: string | null; reason: string; value: string; scripted: number; created_at: string }>("SELECT * FROM tuning_versions ORDER BY id DESC").map((v) => {
      const own = events.filter((e) => e.version === v.id), gate = own.filter((e) => e.kind === "gate").at(-1)?.data;
      return {
        id: v.id, parent: v.parent, patch: v.patch ? JSON.parse(v.patch) as Patch : null, reason: v.reason, tuning: Tuning.parse(JSON.parse(v.value)), gate: gate ? JSON.parse(gate) as Gate : null, scripted: !!v.scripted, createdAt: v.created_at,
        status: v.id === active ? "active" : own.some((e) => e.kind === "activate") ? "inactive" : own.some((e) => e.kind === "reject") ? "rejected" : "candidate",
      };
    });
  }
  version(id: number): Version { const v = this.versions().find((x) => x.id === id); if (!v) throw new ArcError("NOT_FOUND", "没有这个调教版本"); return v; }
  propose(parent: number, patch: Patch, reason: string, value: Tuning, scripted: boolean): number {
    return this.run("INSERT INTO tuning_versions (parent,patch,reason,value,scripted) VALUES (?,?,?,?,?)", parent, JSON.stringify(patch), reason, JSON.stringify(value), Number(scripted));
  }
  gate(version: number, gate: Gate): void { this.run("INSERT INTO tuning_events (version,kind,data) VALUES (?,'gate',?)", version, JSON.stringify(gate)); }
  decide(id: number, decision: "approve" | "reject", scripted: boolean): Version {
    return tx(this.db, () => {
      const v = this.version(id);
      if (v.status !== "candidate") throw new ArcError("NOT_AWAITING", "这个版本已经处理过了", { status: v.status });
      if (decision === "reject") { this.run("INSERT INTO tuning_events (version,kind) VALUES (?,'reject')", id); return this.version(id); }
      if (!v.gate) throw new ArcError("CONFLICT", "这个补丁还没有跑完验收，不能批准");
      if (v.gate.problems.length) throw new ArcError("CONFLICT", "验收没有通过，不能批准", { problems: v.gate.problems });
      if (v.scripted && !scripted) throw new ArcError("CONFLICT", "这个补丁只用脚本答案演练过，不能用于真实写作");
      const active = this.versions().find((x) => x.status === "active")!;
      if (v.parent !== active.id) throw new ArcError("STALE", "验收之后正在使用的版本已经变了，请重新跑一轮改进");
      this.run("INSERT INTO tuning_events (version,kind) VALUES (?,'activate')", id);
      return this.version(id);
    });
  }
  rollback(id: number): Version {
    return tx(this.db, () => {
      if (this.version(id).status !== "inactive") throw new ArcError("CONFLICT", "只能回到以前使用过的版本");
      this.run("INSERT INTO tuning_events (version,kind) VALUES (?,'activate')", id);
      return this.version(id);
    });
  }


  samples(): Sample[] {
    return this.all<{ id: number; title: string; text: string; writer: Sample["writer"]; score: Score | null }>("SELECT s.*, (SELECT score FROM judge_labels l WHERE l.sample=s.id ORDER BY l.id DESC LIMIT 1) score FROM judge_samples s ORDER BY s.id").map((s) => {
      const j = this.one<{ score: Score; reasons: string; issues: string; backend: string; run_id: number }>("SELECT * FROM judge_scores WHERE sample=? ORDER BY id DESC LIMIT 1", s.id);
      return { id: s.id, title: s.title, chars: s.text.replace(/\s/g, "").length, writer: s.writer, score: s.score, judged: j ? { score: j.score, reasons: JSON.parse(j.reasons) as NonNullable<Sample["judged"]>["reasons"], issues: JSON.parse(j.issues) as NonNullable<Sample["judged"]>["issues"], backend: j.backend, runId: j.run_id } : null };
    });
  }
  sample(id: number): Sample { const s = this.samples().find((x) => x.id === id); if (!s) throw new ArcError("NOT_FOUND", "没有这个样本"); return s; }
  sampleText(id: number): string { this.sample(id); return this.one<{ text: string }>("SELECT text FROM judge_samples WHERE id=?", id)!.text; }
  addSample(i: Input<"judge.add">): Sample { return this.sample(this.run("INSERT INTO judge_samples (title,text,writer) VALUES (?,?,?)", i.title.trim(), i.text.trim(), i.writer)); }
  label(id: number, score: Score): Sample { this.sample(id); this.run("INSERT INTO judge_labels (sample,score) VALUES (?,?)", id, score); return this.sample(id); }
  addScore(sample: number, runId: number, v: { score: Score; reasons: unknown; issues: unknown }, backend: string): void { this.run("INSERT INTO judge_scores (sample,run_id,score,reasons,issues,backend) VALUES (?,?,?,?,?,?)", sample, runId, v.score, JSON.stringify(v.reasons), JSON.stringify(v.issues), backend); }
  seedCalibration(): { added: number } {
    const have = new Set(this.all<{ title: string }>("SELECT title FROM judge_samples").map((r) => r.title));
    const mix = (t: string) => [...t].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
    const missing = CALIBRATION_SET.filter((p) => !have.has(p.title)).sort((a, b) => mix(a.title) - mix(b.title));
    tx(this.db, () => { for (const p of missing) this.run("INSERT INTO judge_samples (title,text,writer) VALUES (?,?,?)", p.title, p.text, "claude"); });
    return { added: missing.length };
  }
  judge(): Output<"judge.samples"> {
    const samples = this.samples();
    const pairs: Pair[] = samples.flatMap((s) => (s.score !== null && s.judged ? [{ id: s.id, human: s.score, judge: s.judged.score }] : []));
    const all = summarize(pairs), holdout = summarize(pairs.filter((p) => inHoldout(p.id)));
    const perScore = SCORES.map((x) => pairs.filter((p) => p.human === x).length);
    const pct = (a: number, b: number) => `${a}/${b}`;
    const problems = [
      ...(all.compared < NEEDED.compared ? [`还差 ${NEEDED.compared - all.compared} 个你打过分、Judge 也评过的样本`] : []),
      ...SCORES.filter((x) => perScore[x]! < NEEDED.perScore).map((x) => `你打 ${x} 分的样本只有 ${perScore[x]} 个，至少要 ${NEEDED.perScore} 个`),
      ...(all.compared >= NEEDED.compared && holdout.compared < NEEDED.holdout ? [`验收集只有 ${holdout.compared} 个样本，至少要 ${NEEDED.holdout} 个`] : []),
      ...(holdout.compared >= NEEDED.holdout && holdout.exact / holdout.compared < NEEDED.exact ? [`验收集与你一致的只有 ${pct(holdout.exact, holdout.compared)}，需要达到 ${NEEDED.exact * 100}%`] : []),
      ...(holdout.compared >= NEEDED.holdout && (holdout.kappa ?? 0) < NEEDED.kappa ? [`验收集加权 Kappa 是 ${holdout.kappa ?? "无法计算"}，需要达到 ${NEEDED.kappa}`] : []),
      ...(all.opposite ? [`有 ${all.opposite} 个样本一个给 0、一个给 2`] : []),
    ];
    return {
      samples,
      calibration: {
        labelled: samples.filter((s) => s.score !== null).length, compared: all.compared, exact: all.exact, opposite: all.opposite, kappa: all.kappa,
        perScore, confusion: confusion(pairs), holdout, ready: !problems.length, needed: problems.length ? problems.join("；") : "已达标",
      },
    };
  }
}

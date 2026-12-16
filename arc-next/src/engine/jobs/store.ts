import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Citation, Issue, JobSpec, ProposalContent, Review, StepName, StepStatus } from "../../shared/domain.ts";
import type { ChangeEvent, Output } from "../../shared/ipc.ts";
import { tx } from "../db/open.ts";
import { ArcError } from "../errors.ts";
import type { ModelReply } from "../models/claude-cli.ts";
import { ModelError } from "../models/errors.ts";
import { yuan } from "../models/pricing.ts";
import { Queries, type JobRow } from "../queries.ts";
import type { Store } from "../store.ts";

type Arg = string | number | null;
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
export interface Evidence { citations: Citation[]; issues: Issue[]; gaps: string[]; reviews: Review[] }
export interface CallInfo { backend: string; effort: string; purpose: string; requestHash: string; skillHash: string; contextHash: string; estimate: number; tuning: number;
  limits: { call: number; job: number };
  /** Set for API backends: the worst-case price replaces the token limits. */
  money?: { estimateMicro: number; jobMicro: number } }

/** Job bookkeeping. Every method is one transaction, so whatever kills the engine, the next start can tell exactly what had finished. */
export class JobStore extends Queries {
  private readonly store: Store;
  private readonly emit: (event: ChangeEvent) => void;
  constructor(db: DatabaseSync, store: Store, emit: (event: ChangeEvent) => void = () => {}) { super(db); this.store = store; this.emit = emit; }
  private run(sql: string, ...args: Arg[]) { return this.db.prepare(sql).run(...args); }
  private changed(jobId: string) { this.emit({ topic: "jobs", bookId: this.jobRow(jobId).book_id }); }

  /**
   * Once per engine start, before anything runs. Only one engine exists, so a "running" job has no one running it.
   * A call that was sent and never answered makes the outcome unknown; it keeps its worst-case charge.
   */
  recover(): number {
    return tx(this.db, () => {
      this.run(`UPDATE job_steps SET ended_at=${NOW}, error='INTERRUPTED: 引擎停止',
        status = CASE WHEN EXISTS (SELECT 1 FROM model_calls WHERE step_id=job_steps.id AND status='sent') THEN 'outcome_unknown' ELSE 'interrupted' END WHERE status='running'`);
      this.run("UPDATE model_calls SET status='unknown', error='INTERRUPTED: 引擎停止前没有收到结果' WHERE status='sent'");
      return Number(this.run(`UPDATE jobs SET status='interrupted', error_code='INTERRUPTED', error='上次运行中途停止，可以从停下的地方继续', updated_at=${NOW} WHERE status='running'`).changes);
    });
  }

  create(bookId: string, spec: JobSpec): string {
    const id = `j-${randomUUID()}`;
    tx(this.db, () => {
      this.requireBook(bookId);
      if (this.one("SELECT 1 FROM jobs WHERE book_id=? AND status IN ('running','interrupted','failed')", bookId)) throw new ArcError("NOT_AWAITING", "这本书还有没完成的写作任务，请先继续或放弃它");
      if (this.one("SELECT 1 FROM jobs j JOIN proposals p ON p.id=j.proposal_id WHERE j.book_id=? AND p.status='awaiting_author'", bookId)) throw new ArcError("NOT_AWAITING", "上一份写作提案还在等你决定");
      const founded = this.entityMap(bookId).current.has("setting/brief");
      if (spec.kind === "foundation" && founded) throw new ArcError("INVALID", "这本书已经有建书设定了");
      if (spec.kind === "chapter" && !founded) throw new ArcError("INVALID", "还没有建书设定，请先完成建书并确认");
      const chapter = spec.kind === "chapter" ? (this.chapters(bookId).at(-1)?.number ?? 0) + 1 : null;
      this.run("INSERT INTO jobs (id,book_id,kind,chapter,spec,status) VALUES (?,?,?,?,?,'running')", id, bookId, spec.kind, chapter, JSON.stringify(spec.kind === "chapter" ? { ...spec, language: spec.language ?? this.settings().language } : spec));
    });
    this.changed(id);
    return id;
  }

  resume(id: string, acknowledgeUnknown: boolean): void {
    tx(this.db, () => {
      const job = this.jobRow(id);
      if (job.status !== "interrupted" && job.status !== "failed") throw new ArcError("NOT_AWAITING", "这个任务不能继续", { status: job.status });
      if (this.outcomeUnknown(id) && !acknowledgeUnknown) throw new ArcError("CONFLICT", "上一次模型请求已发出但没有收到结果，继续可能重复计费，需要你先同意", { outcomeUnknown: true });
      this.run(`UPDATE jobs SET status='running', error_code=NULL, error=NULL, updated_at=${NOW} WHERE id=?`, id);
    });
    this.changed(id);
  }
  halt(id: string, status: "interrupted" | "failed", code: string, message: string): void {
    tx(this.db, () => this.run(`UPDATE jobs SET status=?, error_code=?, error=?, updated_at=${NOW} WHERE id=? AND status='running'`, status, code, message.slice(0, 600), id));
    this.changed(id);
  }
  discard(id: string): void {
    tx(this.db, () => {
      const { status } = this.jobRow(id);
      if (status === "cancelled") return;
      if (status !== "interrupted" && status !== "failed") throw new ArcError("NOT_AWAITING", "只能放弃已经停下的任务", { status });
      this.run(`UPDATE jobs SET status='cancelled', updated_at=${NOW} WHERE id=?`, id);
    });
    this.changed(id);
  }

  // ── steps ──────────────────────────────────────────────────────────────────

  /** Same input, already done: the stored output is the answer. */
  findDone(jobId: string, name: StepName, inputHash: string): unknown {
    const row = this.one<{ output: string }>("SELECT output FROM job_steps WHERE job_id=? AND name=? AND input_hash=? AND status='done' ORDER BY id DESC LIMIT 1", jobId, name, inputHash);
    return row && (JSON.parse(row.output) as unknown);
  }
  startStep(jobId: string, name: StepName, round: number, inputHash: string): number {
    const id = tx(this.db, () => {
      if (this.jobRow(jobId).status !== "running") throw new ModelError("CANCELLED", "任务已停止");
      this.run(`UPDATE jobs SET updated_at=${NOW} WHERE id=?`, jobId);
      return Number(this.run("INSERT INTO job_steps (job_id,name,round,input_hash,status) VALUES (?,?,?,?,'running')", jobId, name, round, inputHash).lastInsertRowid);
    });
    this.changed(jobId);
    return id;
  }
  finishStep(jobId: string, stepId: number, output: unknown): void {
    tx(this.db, () => this.run(`UPDATE job_steps SET status='done', output=?, ended_at=${NOW} WHERE id=?`, JSON.stringify(output), stepId));
    this.changed(jobId);
  }
  failStep(jobId: string, stepId: number, status: Exclude<StepStatus, "running" | "done">, error: string): void {
    tx(this.db, () => this.run(`UPDATE job_steps SET status=?, error=?, ended_at=${NOW} WHERE id=?`, status, error.slice(0, 600), stepId));
    this.changed(jobId);
  }

  // ── model calls ────────────────────────────────────────────────────────────

  /**
   * An answer that arrived before the step was cut short is paid for, so use it.
   * Not after BAD_OUTPUT: there the stored answers are the problem.
   */
  storedReply(jobId: string, name: StepName, requestHash: string): ModelReply | undefined {
    const row = this.one<{ reply: string }>(`SELECT c.reply FROM model_calls c JOIN job_steps s ON s.id=c.step_id
      WHERE s.job_id=? AND s.name=? AND c.request_hash=? AND c.status='ok' AND s.status IN ('interrupted','outcome_unknown','failed') AND COALESCE(s.error,'') NOT LIKE 'BAD_OUTPUT%' ORDER BY c.id DESC LIMIT 1`, jobId, name, requestHash);
    return row && (JSON.parse(row.reply) as ModelReply);
  }

  saveLocalizations(pairs: ReadonlyArray<readonly [hash: string, text: string]>): void {
    tx(this.db, () => { for (const [hash, text] of pairs) this.run("INSERT INTO localizations (hash,text) VALUES (?,?) ON CONFLICT (hash) DO NOTHING", hash, text); });
  }
  /** Would the worst case fit right now, counting calls still in flight? */
  fitsJob(jobId: string, { estimate, limits, money }: Pick<CallInfo, "estimate" | "limits" | "money">): boolean {
    return money ? money.estimateMicro === 0 || this.jobMicro(jobId) + money.estimateMicro <= money.jobMicro : this.jobTokens(jobId) + estimate <= limits.job;
  }

  /** Written before sending. A call whose worst case does not fit is recorded as refused and never sent. */
  openCall(jobId: string, stepId: number, c: CallInfo): number {
    const { id, refusal } = tx(this.db, () => {
      const spent = this.jobTokens(jobId), { money } = c;
      const refusal = money ? (this.fitsJob(jobId, c) ? null : `本任务的 API 已花 ${yuan(this.jobMicro(jobId))}，这次最多 ${yuan(money.estimateMicro)}，超过单章上限 ${yuan(money.jobMicro)}，没有发出`)
        : c.estimate > c.limits.call ? `这次调用最多 ${c.estimate} token，超过单次上限 ${c.limits.call}，没有发出`
        : spent + c.estimate > c.limits.job ? `本任务已用 ${spent}，这次最多 ${c.estimate}，超过单个任务上限 ${c.limits.job}，没有发出` : null;
      const id = Number(this.run("INSERT INTO model_calls (step_id,backend,effort,purpose,request_hash,skill_hash,context_hash,status,estimate,charged,cost_micro,tuning,error) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        stepId, c.backend, c.effort, c.purpose, c.requestHash, c.skillHash, c.contextHash, refusal ? "refused" : "sent", c.estimate, refusal ? 0 : c.estimate, money ? (refusal ? 0 : money.estimateMicro) : null, c.tuning, refusal && `BUDGET: ${refusal}`).lastInsertRowid);
      return { id, refusal };
    });
    if (refusal) throw new ModelError("BUDGET", refusal);
    return id;
  }
  closeCall(id: number, reply: ModelReply, charged: number): void {
    const u = reply.usage;
    tx(this.db, () => this.run("UPDATE model_calls SET status='ok', model=?, charged=?, input=?, output=?, cache_write=?, cache_read=?, thinking=?, cost_micro=?, duration_ms=?, reply=? WHERE id=?",
      reply.model, charged, u.input, u.output, u.cacheWrite, u.cacheRead, u.thinking ?? null, reply.costMicro ?? null, Math.round(reply.durationMs), JSON.stringify(reply), id));
  }
  failCall(id: number, status: "refused" | "failed" | "unknown", charged: number, costMicro: number | null, error: string): void {
    tx(this.db, () => this.run("UPDATE model_calls SET status=?, charged=?, cost_micro=?, error=? WHERE id=?", status, charged, costMicro, error.slice(0, 400), id));
  }

  /** Proposal, its evidence and "job ready" appear together or not at all. */
  propose(jobId: string, round: number, content: ProposalContent, evidence: Evidence): string {
    const job = this.jobRow(jobId);
    const { id } = this.store.createProposal(job.book_id, content, "model", (proposalId) => {
      if (this.jobRow(jobId).status !== "running") throw new ModelError("CANCELLED", "任务已停止");
      this.run("INSERT INTO proposal_evidence (proposal_id,job_id,citations,issues,gaps,reviews) VALUES (?,?,?,?,?,?)", proposalId, jobId, JSON.stringify(evidence.citations), JSON.stringify(evidence.issues), JSON.stringify(evidence.gaps), JSON.stringify(evidence.reviews));
      this.run(`INSERT INTO job_steps (job_id,name,round,input_hash,status,output,ended_at) VALUES (?,'propose',?,'','done','{}',${NOW})`, jobId, round);
      this.run(`UPDATE jobs SET status='ready', proposal_id=?, updated_at=${NOW} WHERE id=?`, proposalId, jobId);
    });
    this.changed(jobId);
    return id;
  }

  view(id: string): Output<"jobs.start"> { return this.jobOut(this.jobRow(id)); }
  jobOf(id: string): JobRow { return this.jobRow(id); }
}

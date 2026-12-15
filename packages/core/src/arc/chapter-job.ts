import { join } from "node:path";
import { ArcError, readJsonFile, writeJsonFile } from "./hash.js";
import { arcPaths } from "./paths.js";
import { loadTruth } from "./truth.js";
import { DEFAULT_AUDIT_CONFIG, blockingIssues, runAudit, type AuditConfig, type ChapterDraft, type SemanticReviewer } from "./audit.js";
import type { StyleRules } from "./author-memory.js";
import { searchSettings } from "./citation.js";
import { ProposalStore, type ChapterProposal } from "./proposal.js";
import { invokeArcTool } from "./tools.js";
import { ArcBudgetExceeded, ChapterTracer, type ChapterBudget } from "./trace.js";
import type { ArcModel, ArcModelContext } from "./model.js";

/**
 * Long-running chapter job:
 *   outline → draft → audit ⇄ revise → await_author → persist → state_update → done
 *
 * The job record is written after every stage, so a crash or abort resumes
 * from the last persisted stage without redoing earlier model calls.
 * A model "finishing" never ends the job: it parks at await_author until the
 * author confirms (→ persist) or rejects (→ rejected).
 */

export type ChapterStage = "outline" | "draft" | "audit" | "revise" | "await_author" | "persist" | "state_update" | "done";
export type ChapterJobStatus = "running" | "awaiting_author" | "done" | "rejected" | "halted";

export interface ChapterJob {
  readonly chapter: number;
  stage: ChapterStage;
  status: ChapterJobStatus;
  outline?: string;
  proposalId?: string;
  revisions: number;
  lastError?: { code: string; message: string };
  history: Array<{ stage: ChapterStage; status: ChapterJobStatus; at: string }>;
}

export interface ChapterJobDeps {
  readonly bookDir: string;
  readonly model: ArcModel;
  readonly style: StyleRules;
  readonly auditConfig?: AuditConfig;
  readonly reviewers?: ReadonlyArray<SemanticReviewer>;
  readonly budget?: ChapterBudget;
  readonly maxRevisions?: number;
  readonly promptSuffix?: string;
  /** Patchable retrieval surface (eval/rsi.ts). */
  readonly settingSearchLimit?: number;
  readonly clock?: () => number;
  readonly now?: () => string;
  /** Optional sink for human-readable progress lines. */
  readonly log?: (line: string) => void;
}

export interface ChapterJobResult {
  readonly job: ChapterJob;
  readonly proposal?: ChapterProposal;
}

export async function loadChapterJob(bookDir: string, chapter: number): Promise<ChapterJob | null> {
  return readJsonFile<ChapterJob>(arcPaths.job(bookDir, chapter));
}

export async function runChapterJob(deps: ChapterJobDeps, chapter: number, options: { readonly resumeHalted?: boolean } = {}): Promise<ChapterJobResult> {
  const now = deps.now ?? (() => new Date().toISOString());
  const log = deps.log ?? (() => undefined);
  const proposals = new ProposalStore(deps.bookDir, now);
  const tracer = await ChapterTracer.open(deps.bookDir, chapter, { ...(deps.budget ? { budget: deps.budget } : {}), ...(deps.clock ? { clock: deps.clock } : {}) });
  const maxRevisions = deps.maxRevisions ?? 2;

  let job: ChapterJob = (await loadChapterJob(deps.bookDir, chapter)) ?? {
    chapter, stage: "outline", status: "running", revisions: 0, history: [{ stage: "outline", status: "running", at: now() }],
  };
  // A reverted commit reopens the chapter: start a fresh run, keep the old history.
  if (job.status === "done" && job.proposalId && (await proposals.get(job.proposalId)).status === "reverted") {
    log(`第${chapter}章 上次提交 ${job.proposalId} 已撤销，重新开始`);
    job = { chapter, stage: "outline", status: "running", revisions: 0, history: [...job.history, { stage: "outline", status: "running", at: now() }] };
  }
  if (job.status === "done" || job.status === "rejected") return { job, ...(job.proposalId ? { proposal: await proposals.get(job.proposalId) } : {}) };
  if (job.status === "halted" && !options.resumeHalted) {
    throw new ArcError("ARC_JOB_HALTED", `Chapter ${chapter} job is halted (${job.lastError?.code}); resume explicitly after raising the budget`);
  }
  if (job.lastError) log(`第${chapter}章 从持久化阶段 "${job.stage}" 续跑（上次中断：${job.lastError.code}）`);
  job = { ...job, status: "running" };
  delete job.lastError;

  const save = async () => { await writeJsonFile(arcPaths.job(deps.bookDir, chapter), job); await tracer.save(); };
  const go = async (stage: ChapterStage, status: ChapterJobStatus = "running") => {
    job = { ...job, stage, status, history: [...job.history, { stage, status, at: now() }] };
    tracer.event("stage", stage, { status });
    await save();
  };
  const toolCtx = (caller: "model" | "author" | "system") => ({ bookDir: deps.bookDir, caller, onCall: (r: Parameters<ChapterTracer["tool"]>[0]) => tracer.tool(r) });
  const modelCtx = async (): Promise<ArcModelContext> => {
    const truth = await loadTruth(deps.bookDir);
    const query = job.outline ?? Object.values(truth.settings).map((s) => s.title).join(" ");
    const citations = (await invokeArcTool(toolCtx("model"), { tool: "search_settings", input: { query, limit: deps.settingSearchLimit ?? 3 } })) as ReturnType<typeof searchSettings>;
    return { chapter, truth, style: deps.style, citations, ...(deps.promptSuffix ? { promptSuffix: deps.promptSuffix } : {}) };
  };

  try {
    for (;;) {
      switch (job.stage) {
        case "outline": {
          const r = await deps.model.outline(await modelCtx());
          tracer.model("outline", r.usage);
          job.outline = r.value;
          log(`第${chapter}章 大纲完成`);
          await go("draft");
          break;
        }
        case "draft": {
          const r = await deps.model.draft(await modelCtx(), job.outline ?? "");
          tracer.model("draft", r.usage);
          const p = (await invokeArcTool(toolCtx("model"), { tool: "propose_chapter", input: { draft: r.value } })) as ChapterProposal;
          job.proposalId = p.id;
          log(`第${chapter}章 草稿提案 ${p.id}（未落盘）`);
          await go("audit");
          break;
        }
        case "audit": {
          const p = await proposals.get(job.proposalId!);
          // Idempotent on resume: an already-audited proposal keeps its recorded report.
          let report = p.audit;
          if (p.status === "draft" || !report) {
            report = await runAudit(p, await loadTruth(deps.bookDir), deps.style, deps.auditConfig ?? DEFAULT_AUDIT_CONFIG, deps.reviewers ?? []);
            await proposals.attachAudit(p.id, report);
            tracer.audit(report.verdict, report.issues.length);
          }
          const blocking = blockingIssues(report);
          if (blocking.length) log(`第${chapter}章 审计拦截：${blocking.map((i) => `${i.code}[${i.severity}]`).join(", ")}`);
          else log(`第${chapter}章 审计通过（${report.issues.length} 条提示）`);
          if (blocking.length && job.revisions < maxRevisions) { await go("revise"); break; }
          if ((await proposals.get(p.id)).status === "audited") await proposals.submitToAuthor(p.id);
          if (blocking.length) log(`第${chapter}章 修订 ${job.revisions} 次后仍有冲突，挂起转作者裁决`);
          await go("await_author", "awaiting_author");
          break;
        }
        case "revise": {
          const p = await proposals.get(job.proposalId!);
          const r = await deps.model.revise(await modelCtx(), p, p.audit ? blockingIssues(p.audit) : []);
          tracer.model("revise", r.usage);
          await invokeArcTool(toolCtx("model"), { tool: "revise_proposal", input: { proposalId: p.id, draft: r.value satisfies ChapterDraft } });
          job.revisions += 1;
          tracer.revision();
          log(`第${chapter}章 按审计意见修订（第 ${job.revisions} 次）`);
          await go("audit");
          break;
        }
        case "await_author": {
          const p = await proposals.get(job.proposalId!);
          if (p.status === "confirmed") { tracer.event("author", "confirmed"); await go("persist"); break; }
          if (p.status === "rejected") { tracer.event("author", "rejected"); await go("await_author", "rejected"); return { job, proposal: p }; }
          if (p.status === "draft") { await go("audit"); break; }
          if (job.status !== "awaiting_author") await go("await_author", "awaiting_author");
          return { job, proposal: p };
        }
        case "persist": {
          const p = await proposals.commit(job.proposalId!);
          tracer.tool({ tool: "commit_proposal", tier: "commit", caller: "system(after-author-confirm)", ok: true });
          log(`第${chapter}章 已确认落盘（truth revision ${p.commit?.truthRevision}）`);
          await go("state_update");
          break;
        }
        case "state_update": {
          const p = await proposals.get(job.proposalId!);
          const indexPath = join(deps.bookDir, "arc", "state", "chapters.json");
          const index = (await readJsonFile<Array<Record<string, unknown>>>(indexPath)) ?? [];
          const entry = { chapter, proposalId: p.id, title: p.title, truthRevision: p.commit?.truthRevision, chapterHash: p.commit?.chapterHash };
          await writeJsonFile(indexPath, [...index.filter((e) => e.chapter !== chapter), entry].sort((a, b) => Number(a.chapter) - Number(b.chapter)));
          await go("done", "done");
          return { job, proposal: p };
        }
        case "done":
          return { job, ...(job.proposalId ? { proposal: await proposals.get(job.proposalId) } : {}) };
      }
    }
  } catch (error) {
    const code = error instanceof ArcError ? error.code : "ARC_STAGE_FAILED";
    job = { ...job, status: error instanceof ArcBudgetExceeded ? "halted" : "running", lastError: { code, message: error instanceof Error ? error.message : String(error) } };
    await save();
    if (error instanceof ArcBudgetExceeded) {
      log(`第${chapter}章 预算熔断：${error.message}`);
      return { job };
    }
    throw error;
  }
}

/** Author decision on the chapter currently parked at await_author. */
export async function decideChapter(
  bookDir: string, chapter: number, decision: "confirm" | "reject",
  options: { readonly overrideIssueCodes?: ReadonlyArray<string>; readonly note?: string; readonly now?: () => string } = {},
): Promise<ChapterProposal> {
  const job = await loadChapterJob(bookDir, chapter);
  if (!job?.proposalId || job.stage !== "await_author") throw new ArcError("ARC_NOT_AWAITING_AUTHOR", `Chapter ${chapter} is not waiting for the author`, { chapter, stage: job?.stage ?? null });
  return new ProposalStore(bookDir, options.now).authorDecide(job.proposalId, decision, {
    actor: "author", ...(options.overrideIssueCodes ? { overrideIssueCodes: options.overrideIssueCodes } : {}), ...(options.note ? { note: options.note } : {}),
  });
}

/** A model port that refuses every call: used to advance jobs past author-only stages. */
export const NO_MODEL: ArcModel = {
  outline: async () => { throw new ArcError("ARC_MODEL_UNAVAILABLE", "No model configured for this step"); },
  draft: async () => { throw new ArcError("ARC_MODEL_UNAVAILABLE", "No model configured for this step"); },
  revise: async () => { throw new ArcError("ARC_MODEL_UNAVAILABLE", "No model configured for this step"); },
};

/**
 * After the author confirms/rejects, advance the chapter job without a model:
 * confirmed → persist (ProposalStore.commit → persistTruth) → state_update → done;
 * rejected → rejected. Returns null when the proposal has no job (created outside a job).
 */
export async function continueAfterAuthorDecision(
  bookDir: string, chapter: number, options: { readonly style?: StyleRules; readonly now?: () => string } = {},
): Promise<ChapterJobResult | null> {
  const job = await loadChapterJob(bookDir, chapter);
  if (!job || job.stage !== "await_author") return null;
  return runChapterJob({ bookDir, model: NO_MODEL, style: options.style ?? { bannedWords: [], notes: [] }, ...(options.now ? { now: options.now } : {}) }, chapter);
}

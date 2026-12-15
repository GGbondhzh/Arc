import type { Context, Hono } from "hono";
import { arc } from "@actalk/inkos-core";

/**
 * Arc Studio API (docs/arc/STUDIO_API_CONTRACT.md).
 *
 * Safety rules enforced here:
 *  - approve / reject / undo always pass actor "author" server-side; any client
 *    `actor` field is ignored.
 *  - approve never writes truth itself: it calls ProposalStore.authorDecide and
 *    then the core commit path (chapter job persist stage or ProposalStore.commit),
 *    both of which end in persistTruth's on-disk confirmation check.
 *  - undo calls ProposalStore.revert, which blocks on human edits (409).
 */

export interface ArcRouteDeps {
  readonly bookDir: (bookId: string) => string;
  readonly projectRoot: string;
  /**
   * Model port for /run and /resume. Defaults to the project's InkOS LLM config
   * (arc.resolveArcModelForProject). Resolving to undefined → 503 ARC_MODEL_UNAVAILABLE.
   */
  readonly arcModel?: (bookId: string) => arc.ArcModel | undefined | Promise<arc.ArcModel | undefined>;
  /** Optional event sink (Studio SSE broadcast). */
  readonly events?: (event: string, data: unknown) => void;
}

const STATUS_BY_CODE: Readonly<Record<string, number>> = {
  ARC_HUMAN_EDITED: 409,
  ARC_PROPOSAL_STALE: 409,
  ARC_REVERT_NOT_LATEST: 409,
  ARC_UNRESOLVED_CONFLICTS: 422,
  ARC_JOB_HALTED: 409,
  ARC_BUDGET_EXCEEDED: 429,
  ARC_ILLEGAL_TRANSITION: 409,
  ARC_NOT_AWAITING_AUTHOR: 409,
  ARC_COMMIT_UNAUTHORIZED: 409,
  ARC_REVERT_UNAUTHORIZED: 409,
  ARC_SNAPSHOT_MISSING: 409,
  ARC_ACTOR_FORBIDDEN: 403,
  ARC_PROPOSAL_MISSING: 404,
  ARC_TRUTH_MISSING: 404,
  ARC_TRACE_MISSING: 404,
  ARC_MODEL_UNAVAILABLE: 503,
  ARC_INVALID_REQUEST: 400,
  ARC_MODEL_RATE_LIMITED: 429,
  ARC_MODEL_TIMEOUT: 504,
  ARC_CONTEXT_EXCEEDED: 422,
  ARC_MODEL_FAILED: 502,
  ARC_STAGE_FAILED: 502,
  ARC_CHAPTER_OUT_OF_ORDER: 409,
  ARC_JOB_RUNNING: 409,
  ARC_EVAL_RUN_MISSING: 404,
  ARC_JUDGE_OUTPUT_INVALID: 502,
};

const PROPOSAL_ID = /^ch\d{4}-p\d+$/;
const TERMINAL: ReadonlySet<string> = new Set(["committed", "rejected", "reverted"]);

function fail(c: Context, code: string, message: string, details?: Record<string, unknown>) {
  const status = STATUS_BY_CODE[code] ?? 422;
  return c.json({ error: { code, message, ...(details ? { details } : {}) } }, status as 400);
}

export function handle(fn: (c: Context) => Promise<Response>) {
  return async (c: Context) => {
    try {
      return await fn(c);
    } catch (error) {
      if (error instanceof arc.ArcError) return fail(c, error.code, error.message, error.details);
      throw error;
    }
  };
}

function invalid(message: string): never {
  throw new arc.ArcError("ARC_INVALID_REQUEST", message);
}

function chapterParam(c: Context): number {
  const n = Number(c.req.param("chapter"));
  if (!Number.isInteger(n) || n < 1) invalid(`Invalid chapter: ${c.req.param("chapter")}`);
  return n;
}

function proposalParam(c: Context): string {
  const id = c.req.param("proposalId") ?? "";
  if (!PROPOSAL_ID.test(id)) invalid(`Invalid proposal id: ${id}`);
  return id;
}

async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const parsed = await c.req.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function stringList(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) invalid(`${field} must be a string array`);
  return value as string[];
}

async function truthOrNull(bookDir: string): Promise<arc.StoryTruth | null> {
  try { return await arc.loadTruth(bookDir); } catch (e) {
    if (e instanceof arc.ArcError && e.code === "ARC_TRUTH_MISSING") return null;
    throw e;
  }
}

function auditSummary(p: arc.ChapterProposal) {
  if (!p.audit) return null;
  const blocking = arc.blockingIssues(p.audit);
  return { verdict: p.audit.verdict, totalIssues: p.audit.issues.length, blockingIssues: blocking.length, blockingCodes: [...new Set(blocking.map((i) => i.code))] };
}

async function proposalView(bookDir: string, p: arc.ChapterProposal, truth: arc.StoryTruth) {
  const isStale = !TERMINAL.has(p.status) && p.baseRevision !== truth.revision;
  return {
    id: p.id, chapter: p.chapter, title: p.title, status: p.status,
    baseRevision: p.baseRevision, isStale, revisions: p.revisions,
    wordCount: arc.draftWordCount(p.text), ops: p.ops,
    // Pending proposals preview against the current truth; finished ones show their ops only.
    truthDiffPreview: TERMINAL.has(p.status) ? [] : arc.previewTruthOpsDiff(truth, p.ops, p.chapter),
    auditSummary: auditSummary(p),
    authorOverrides: p.authorOverrides ?? [],
    commit: p.commit ?? null,
    revertEligibility: await arc.checkRevertEligibility(bookDir, p, truth),
    history: p.history,
  };
}

async function requireTruth(bookDir: string): Promise<arc.StoryTruth> {
  return arc.loadTruth(bookDir);
}

export interface ArcRouteHandles {
  /** Used by the legacy POST /books/:id/write-next when the body says mode: "arc". */
  readonly writeNext: (c: Context, input: Record<string, unknown>) => Promise<Response>;
}

export function registerArcRoutes(app: Hono, deps: ArcRouteDeps): ArcRouteHandles {
  const running = new Map<string, number>();
  const emit = (event: string, data: Record<string, unknown>) => { try { deps.events?.(event, data); } catch { /* event sinks never break requests */ } };
  const base = "/api/v1/books/:id/arc";
  const dir = (c: Context) => deps.bookDir(c.req.param("id") ?? "");

  app.get(`${base}/truth`, handle(async (c) => {
    const truth = await requireTruth(dir(c));
    const hooks = Object.values(truth.hooks);
    return c.json({
      truth, truthHash: arc.truthHash(truth),
      counts: {
        characters: Object.keys(truth.characters).length, settings: Object.keys(truth.settings).length,
        secrets: Object.keys(truth.secrets).length, openHooks: hooks.filter((h) => h.status === "open").length,
        resolvedHooks: hooks.filter((h) => h.status === "resolved").length, timeline: truth.timeline.length,
      },
    });
  }));

  app.get(`${base}/pipeline`, handle(async (c) => {
    const bookDir = dir(c);
    const truth = await truthOrNull(bookDir);
    const includeEvents = c.req.query("includeTraceEvents") === "true";
    const store = new arc.ProposalStore(bookDir);
    const jobs = await arc.listChapterJobs(bookDir);
    const chapters = await Promise.all(jobs.map(async (job) => {
      const p = job.proposalId ? await store.get(job.proposalId).catch(() => null) : null;
      const trace = await arc.loadChapterTrace(bookDir, job.chapter);
      const { events, toolCalls, ...traceRest } = trace ?? ({} as Partial<arc.ChapterTrace>);
      return {
        chapter: job.chapter, stage: job.stage, status: job.status, revisions: job.revisions,
        proposalId: job.proposalId ?? null, proposalStatus: p?.status ?? null,
        title: p?.title ?? null, wordCount: p ? arc.draftWordCount(p.text) : null,
        auditSummary: p ? auditSummary(p) : null,
        ...(job.lastError ? { lastError: job.lastError } : {}),
        traceSummary: trace ? {
          durationMs: traceRest.durationMs, tokens: traceRest.tokens, modelCalls: traceRest.modelCalls,
          toolCallCount: toolCalls?.length ?? 0, auditCount: traceRest.auditCount, revisionCount: traceRest.revisionCount,
          budgetExceeded: traceRest.budgetExceeded, ...(includeEvents ? { events } : {}),
        } : null,
        history: job.history,
      };
    }));
    return c.json({ bookId: c.req.param("id"), truthRevision: truth?.revision ?? null, chapters });
  }));

  app.get(`${base}/chapters/:chapter/trace`, handle(async (c) => {
    const chapter = chapterParam(c);
    const trace = await arc.loadChapterTrace(dir(c), chapter);
    if (!trace) throw new arc.ArcError("ARC_TRACE_MISSING", `No trace for chapter ${chapter}`, { chapter });
    return c.json(trace);
  }));

  const modelFor = async (bookId: string): Promise<arc.ArcModel> => {
    const model = deps.arcModel ? await deps.arcModel(bookId) : await arc.resolveArcModelForProject(deps.projectRoot);
    if (!model) {
      throw new arc.ArcError("ARC_MODEL_UNAVAILABLE", "No usable model service is configured for this project. Configure one in Studio → 模型配置, then retry.");
    }
    return model;
  };

  const parseBudget = (input: Record<string, unknown>): { maxTokens: number } | undefined => {
    const budget = input.budget as { maxTokens?: unknown } | undefined;
    if (budget === undefined) return undefined;
    if (typeof budget !== "object" || budget === null || !Number.isInteger(budget.maxTokens) || (budget.maxTokens as number) < 1) {
      invalid("budget.maxTokens must be a positive integer");
    }
    return { maxTokens: budget.maxTokens as number };
  };

  /** Validate, resolve the model and take the per-book run lock. Throws ArcError (sync errors → HTTP status). */
  const prepareRun = async (bookId: string, chapter: number, mode: "run" | "resume") => {
    const bookDir = deps.bookDir(bookId);
    bookIds.set(bookDir, bookId);
    if (mode === "run") {
      const existing = await arc.loadChapterJob(bookDir, chapter);
      const truth = await arc.loadTruth(bookDir);
      if (!existing && chapter !== truth.lastCommittedChapter + 1) {
        throw new arc.ArcError("ARC_CHAPTER_OUT_OF_ORDER", `Next chapter to start is ${truth.lastCommittedChapter + 1}`, { chapter, nextChapter: truth.lastCommittedChapter + 1 });
      }
    }
    const model = await modelFor(bookId);
    if (running.has(bookDir)) {
      throw new arc.ArcError("ARC_JOB_RUNNING", "An Arc chapter job is already running for this book", { chapter: running.get(bookDir) });
    }
    running.set(bookDir, chapter);
    return { bookDir, model, release: () => { running.delete(bookDir); } };
  };

  const bookIds = new Map<string, string>();
  const bookIdOf = (bookDir: string) => bookIds.get(bookDir) ?? "";
  const execute = async (bookDir: string, model: arc.ArcModel, chapter: number, budget: { maxTokens: number } | undefined, resumeHalted: boolean) => {
    const style = await new arc.AuthorMemory(deps.projectRoot).styleRules();
    // RSI: the project's active tunable config (changed only by an applied, promoted patch).
    const { activeConfig } = await new arc.ArcEvalStore(deps.projectRoot).loadRsiState();
    const bookId = bookIdOf(bookDir);
    emit("arc:job:updated", { bookId, chapter, stage: null, status: "running" });
    const result = await arc.runChapterJob({
      bookDir, model, style, ...(budget ? { budget } : {}),
      log: (message: string) => emit("arc:job:progress", { bookId, chapter, message }),
      auditConfig: activeConfig.audit,
      settingSearchLimit: activeConfig.retrieval.settingSearchLimit,
      ...(activeConfig.prompt.promptSuffix ? { promptSuffix: activeConfig.prompt.promptSuffix } : {}),
    }, chapter, { resumeHalted }).catch((error) => {
      emit("arc:job:updated", { bookId, chapter, stage: null, status: "error", code: error instanceof arc.ArcError ? error.code : "ARC_STAGE_FAILED" });
      throw error;
    });
    emit("arc:job:updated", { bookId, chapter, stage: result.job.stage, status: result.job.status, proposalId: result.proposal?.id ?? null, ...(result.job.lastError ? { code: result.job.lastError.code } : {}) });
    if (result.proposal) emit("arc:proposal:updated", { bookId, chapter, proposalId: result.proposal.id, status: result.proposal.status });
    return result;
  };

  const runJob = async (c: Context, mode: "run" | "resume") => {
    const chapter = chapterParam(c);
    const input = await body(c);
    const budget = parseBudget(input);
    const { bookDir, model, release } = await prepareRun(c.req.param("id") ?? "", chapter, mode);
    try {
      const result = await execute(bookDir, model, chapter, budget, mode === "resume" && input.resumeHalted === true);
      if (result.job.status === "halted" && result.job.lastError?.code === "ARC_BUDGET_EXCEEDED") {
        return fail(c, "ARC_BUDGET_EXCEEDED", result.job.lastError.message, { chapter, job: result.job });
      }
      return c.json(result);
    } finally {
      release();
    }
  };

  /** Start (or continue) a chapter job with the configured model; runs until await_author / halt / error. */
  app.post(`${base}/chapters/:chapter/run`, handle((c) => runJob(c, "run")));
  /** Continue a halted job (explicit resumeHalted + optional larger budget). */
  app.post(`${base}/chapters/:chapter/resume`, handle((c) => runJob(c, "resume")));

  /**
   * "写下一章" through the Arc gate: chapter = truth.lastCommittedChapter + 1, runs to
   * await_author (nothing is persisted until the author approves). Async by default
   * (202 + events + polling); `?sync=true` waits and returns { job, proposal }.
   */
  const writeNext = async (c: Context, input: Record<string, unknown>, sync: boolean) => {
    const bookId = c.req.param("id") ?? "";
    const budget = parseBudget(input);
    const truth = await arc.loadTruth(deps.bookDir(bookId));
    const chapter = truth.lastCommittedChapter + 1;
    const { bookDir, model, release } = await prepareRun(bookId, chapter, "run");
    const emit = deps.events ?? (() => undefined);
    emit("write:start", { bookId, mode: "arc", chapter });
    const job = execute(bookDir, model, chapter, budget, false).then(
      (result) => {
        emit("write:complete", { bookId, mode: "arc", chapter, status: result.job.status, stage: result.job.stage, proposalId: result.proposal?.id ?? null });
        return result;
      },
      (error) => {
        const code = error instanceof arc.ArcError ? error.code : "ARC_STAGE_FAILED";
        emit("write:error", { bookId, mode: "arc", chapter, code, error: arc.redactSecretLikeText(error instanceof Error ? error.message : String(error)) });
        throw error;
      },
    ).finally(release);
    if (!sync) {
      job.catch(() => undefined); // recorded in the job file (lastError) and emitted above
      return c.json({ status: "running", mode: "arc", bookId, chapter }, 202);
    }
    const result = await job;
    if (result.job.status === "halted" && result.job.lastError?.code === "ARC_BUDGET_EXCEEDED") {
      return fail(c, "ARC_BUDGET_EXCEEDED", result.job.lastError.message, { chapter, job: result.job });
    }
    return c.json(result);
  };

  app.post(`${base}/chapters/write-next`, handle(async (c) => writeNext(c, await body(c), c.req.query("sync") === "true")));


  app.get(`${base}/audits`, handle(async (c) => {
    const bookDir = dir(c);
    const chapterFilter = c.req.query("chapter") ? Number(c.req.query("chapter")) : undefined;
    const severity = c.req.query("severity");
    const onlyBlocking = c.req.query("onlyBlocking") === "true";
    const all = await new arc.ProposalStore(bookDir).list();
    // Latest audited proposal per chapter.
    const latest = new Map<number, arc.ChapterProposal>();
    for (const p of all) if (p.audit) latest.set(p.chapter, p);
    const reports = [...latest.values()]
      .filter((p) => chapterFilter === undefined || p.chapter === chapterFilter)
      .sort((a, b) => a.chapter - b.chapter)
      .map((p) => ({
        proposalId: p.id, proposalStatus: p.status, chapter: p.chapter,
        verdict: p.audit!.verdict, checkedDimensions: p.audit!.checkedDimensions,
        issues: p.audit!.issues.filter((i) => (!severity || i.severity === severity) && (!onlyBlocking || i.severity !== "minor")),
      }));
    return c.json({ bookId: c.req.param("id"), reports });
  }));

  app.get(`${base}/proposals`, handle(async (c) => {
    const bookDir = dir(c);
    const truth = await requireTruth(bookDir);
    const statuses = c.req.query("status")?.split(",").filter(Boolean);
    const chapterFilter = c.req.query("chapter") ? Number(c.req.query("chapter")) : undefined;
    const list = (await new arc.ProposalStore(bookDir).list())
      .filter((p) => (!statuses?.length || statuses.includes(p.status)) && (chapterFilter === undefined || p.chapter === chapterFilter));
    return c.json({ bookId: c.req.param("id"), truthRevision: truth.revision, proposals: await Promise.all(list.map((p) => proposalView(bookDir, p, truth))) });
  }));

  app.get(`${base}/proposals/:proposalId`, handle(async (c) => {
    const bookDir = dir(c);
    const id = proposalParam(c);
    const truth = await requireTruth(bookDir);
    const p = await new arc.ProposalStore(bookDir).get(id);
    return c.json({ ...p, ...(await proposalView(bookDir, p, truth)) });
  }));

  app.post(`${base}/proposals/:proposalId/approve`, handle(async (c) => {
    const bookDir = dir(c);
    const id = proposalParam(c);
    const input = await body(c);
    const overrideIssueCodes = stringList(input.overrideIssueCodes, "overrideIssueCodes");
    const note = typeof input.note === "string" ? input.note : undefined;
    const store = new arc.ProposalStore(bookDir);
    const confirmed = await store.authorDecide(id, "confirm", {
      actor: "author", ...(overrideIssueCodes ? { overrideIssueCodes } : {}), ...(note ? { note } : {}),
    });
    let job: arc.ChapterJob | undefined;
    if (input.autoCommit !== false) {
      const current = await arc.loadChapterJob(bookDir, confirmed.chapter);
      if (current?.proposalId === id && current.stage === "await_author") {
        // Job path: persist stage → ProposalStore.commit → persistTruth (on-disk check).
        const result = await arc.continueAfterAuthorDecision(bookDir, confirmed.chapter);
        job = result?.job;
      } else {
        await store.commit(id);
      }
    }
    const truth = await requireTruth(bookDir);
    const proposal = await proposalView(bookDir, await store.get(id), truth);
    const bookId = c.req.param("id") ?? "";
    emit("arc:proposal:updated", { bookId, chapter: proposal.chapter, proposalId: id, status: proposal.status });
    if (job) emit("arc:job:updated", { bookId, chapter: job.chapter, stage: job.stage, status: job.status, proposalId: id });
    if (proposal.status === "committed") emit("arc:truth:updated", { bookId, revision: truth.revision, reason: "commit", proposalId: id });
    return c.json({ proposal, truthRevision: truth.revision, ...(job ? { job } : {}) });
  }));

  app.post(`${base}/proposals/:proposalId/reject`, handle(async (c) => {
    const bookDir = dir(c);
    const id = proposalParam(c);
    const input = await body(c);
    const note = typeof input.note === "string" ? input.note : undefined;
    const store = new arc.ProposalStore(bookDir);
    const rejected = await store.authorDecide(id, "reject", { actor: "author", ...(note ? { note } : {}) });
    const current = await arc.loadChapterJob(bookDir, rejected.chapter);
    const job = current?.proposalId === id ? (await arc.continueAfterAuthorDecision(bookDir, rejected.chapter))?.job : undefined;
    const truth = await requireTruth(bookDir);
    const bookId = c.req.param("id") ?? "";
    emit("arc:proposal:updated", { bookId, chapter: rejected.chapter, proposalId: id, status: "rejected" });
    if (job) emit("arc:job:updated", { bookId, chapter: job.chapter, stage: job.stage, status: job.status, proposalId: id });
    return c.json({ proposal: await proposalView(bookDir, await store.get(id), truth), ...(job ? { job } : {}) });
  }));

  app.post(`${base}/proposals/:proposalId/undo`, handle(async (c) => {
    const bookDir = dir(c);
    const id = proposalParam(c);
    const store = new arc.ProposalStore(bookDir);
    const reverted = await store.revert(id, { actor: "author" });
    const truth = await requireTruth(bookDir);
    const bookId = c.req.param("id") ?? "";
    emit("arc:proposal:updated", { bookId, chapter: reverted.chapter, proposalId: id, status: "reverted" });
    emit("arc:truth:updated", { bookId, revision: truth.revision, reason: "revert", proposalId: id });
    return c.json({ proposal: await proposalView(bookDir, await store.get(id), truth), truthRevision: truth.revision });
  }));

  return { writeNext: (c: Context, input: Record<string, unknown>) => handle(() => writeNext(c, input, c.req.query("sync") === "true"))(c) };
}

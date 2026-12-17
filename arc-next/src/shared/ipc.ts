import { z } from "zod";
import { ApiProvider, bodies, Change, ChapterDraft, Citation, EvalGroup, EvalStage, Id, Issue, JobSpec, JobStatus, KINDS, PreferenceRule, PreferenceStatus, ProposalContent, ProposalStatus, Patch, Review, Score, Settings, SourceKind, StageChoice, StepName, StepStatus, Tuning, type Kind } from "./domain.ts";

/**
 * UI ↔ engine contract. Both directions are validated.
 * level: read | reversible (drafts, candidates, author's own text) | external (spends model quota or money) | critical (changes trusted facts or limits).
 * A model step may read and draft a proposal; everything else needs the author.
 */
const Kinds = z.enum(KINDS as [Kind, ...Kind[]]);
const Book = z.strictObject({ id: z.string(), title: z.string(), createdAt: z.string(), revision: z.int(), chapters: z.int(), openProposals: z.int() });
const entity = <K extends Kind>(kind: K) => z.strictObject({ kind: z.literal(kind), id: Id, version: z.int(), revision: z.int(), body: bodies[kind] });
export const Entity = z.discriminatedUnion("kind", [
  entity("character"), entity("setting"), entity("secret"), entity("knowledge"), entity("item"),
  entity("hook"), entity("event"), entity("fact"), entity("summary"),
]);
export type Entity = z.infer<typeof Entity>;
const ProposalSummary = z.strictObject({
  id: z.string(), bookId: z.string(), kind: z.enum(["change", "undo"]), source: z.enum(["author", "model"]), status: ProposalStatus,
  title: z.string(), baseRevision: z.int(), changes: z.int(), chapter: z.int().nullable(), createdAt: z.string(), decidedAt: z.string().nullable(), reason: z.string().nullable(),
});
const Commit = z.strictObject({
  revision: z.int(), proposalId: z.string(), kind: z.enum(["change", "undo"]), title: z.string(), createdAt: z.string(), status: ProposalStatus,
  /** True for the single commit that commits.undo would accept (human edits may still block it). */
  undoable: z.boolean(),
});
const ChapterRevision = z.strictObject({ number: z.int(), rev: z.int(), origin: z.enum(["proposal", "author", "undo"]), title: z.string(), text: z.string().nullable(), createdAt: z.string() });
const Preference = z.strictObject({ id: z.int(), rule: PreferenceRule, status: PreferenceStatus, source: z.enum(["author", "edits", "model"]), evidence: z.string(), supersedes: z.int().nullable(), createdAt: z.string() });

const Job = z.strictObject({
  id: z.string(), bookId: z.string(), kind: z.enum(["foundation", "chapter"]), chapter: z.int().nullable(), spec: JobSpec, status: JobStatus,
  /** The step running now, or the one it stopped at. */
  step: StepName.nullable(),
  /** Why it stopped. message can be shown as is. */
  error: z.strictObject({ code: z.string(), message: z.string() }).nullable(),
  /** True: a sent call has no known result. jobs.resume needs acknowledgeUnknown, because it may be billed twice. */
  outcomeUnknown: z.boolean(),
  proposalId: z.string().nullable(), proposalStatus: ProposalStatus.nullable(),
  /** Plan tokens only. */
  tokens: z.int(),
  /** API spending in yuan. Separate from tokens; never convert one into the other. */
  apiCny: z.number(),
  createdAt: z.string(), updatedAt: z.string(),
});
/** Whether a key is saved on this Mac. There is no way to read a key back, not even partly. */
const KeyStatus = z.strictObject({ deepseek: z.boolean(), gemini: z.boolean() });
export type KeyStatus = z.infer<typeof KeyStatus>;
export const KeyTestErrorKind = z.enum(["invalid_key", "network", "rate_limit", "timeout", "other"]);
export type KeyTestErrorKind = z.infer<typeof KeyTestErrorKind>;
export const KeyTestResult = z.strictObject({
  provider: ApiProvider,
  ok: z.boolean(),
  checkedAt: z.string(),
  latencyMs: z.int().nonnegative(),
  /** Only filled when the provider returns balance (e.g. DeepSeek). Never fabricated. */
  balance: z.string().nullable(),
  /** Honest API ledger cost in yuan for this connection check. */
  costCny: z.number().nonnegative(),
  errorKind: KeyTestErrorKind.nullable(),
  /** Chinese status/error summary; never contains any key. */
  message: z.string(),
});
export type KeyTestResult = z.infer<typeof KeyTestResult>;
const Reference = z.strictObject({ id: z.string(), bookId: z.string().nullable(), title: z.string(), version: z.int(), chars: z.int(), updatedAt: z.string() });

const EvalRun = z.strictObject({
  id: z.int(), kind: z.enum(["cases", "improve", "judge", "replay"]), status: z.enum(["running", "done", "failed", "stopped"]),
  choice: StageChoice, groups: z.array(EvalGroup), rounds: z.int(),
  /** The tuning version the cases ran with. */
  tuning: z.int(),
  /** Results only compare when this is the same. */
  casesHash: z.string(),
  /** True: answers came from the built-in script. Proves the plumbing, says nothing about quality. Show it clearly. */
  scripted: z.boolean(),
  passed: z.int(), total: z.int(),
  /** Passed every round. null when safety was not run, or with fewer than three rounds. */
  safetyStable: z.boolean().nullable(),
  tokens: z.int(), costCny: z.number(), error: z.string().nullable(), startedAt: z.string(), endedAt: z.string().nullable(),
});
export type EvalRun = z.infer<typeof EvalRun>;
const EvalResult = z.strictObject({ caseId: z.string(), title: z.string(), group: EvalGroup, stage: EvalStage, round: z.int(), passed: z.boolean(), problems: z.array(z.string()), tokens: z.int(), costCny: z.number(), durationMs: z.int() });
const TuningVersion = z.strictObject({
  id: z.int(), parent: z.int().nullable(), patch: Patch.nullable(), reason: z.string(), tuning: Tuning,
  /** built-in is version 1. Only one is active. rolled_back: was active once. */
  status: z.enum(["candidate", "active", "rejected", "inactive"]),
  /** Filled after verification. problems is empty only when it may be approved. */
  gate: z.strictObject({ runId: z.int(), baselineRunId: z.int(), problems: z.array(z.string()), fixed: z.array(z.string()), holdoutBefore: z.int(), holdoutAfter: z.int(), holdoutTotal: z.int() }).nullable(),
  scripted: z.boolean(), createdAt: z.string(),
});
/** One thing to fix. must: the reader would stumble; better: worth improving. */
export const JudgeIssue = z.strictObject({
  level: z.enum(["must", "better"]), aspect: z.enum(["plot", "character", "dialogue", "prose", "pace"]),
  problem: z.string().trim().min(1).max(200), quote: z.string().min(4).max(200).describe("从正文逐字摘抄"), suggestion: z.string().trim().min(1).max(200).describe("怎么改，具体到这一处"),
});
const JudgeSample = z.strictObject({
  id: z.int(), title: z.string(), chars: z.int(), writer: z.enum(["claude", "agy", "deepseek", "gemini", "author", "unknown"]),
  /** The author's own score. The judge never sees it. */
  score: Score.nullable(),
  /** The newest judge score, with quotes that were checked against the text. */
  judged: z.strictObject({ score: Score, reasons: z.array(z.strictObject({ claim: z.string(), quote: z.string() })), issues: z.array(JudgeIssue), backend: z.string(), runId: z.int() }).nullable(),
});

const method = <L extends "read" | "reversible" | "external" | "critical", I extends z.ZodType, O extends z.ZodType>(level: L, input: I, output: O) => ({ level, input, output });
const bookId = z.string().min(1).max(64), proposalId = z.string().min(1).max(64);

export const requests = {
  "engine.status": method("read", z.strictObject({}), z.strictObject({
    schemaVersion: z.int(), sqlite: z.string(), node: z.string(), skills: z.int(), guardsActive: z.boolean(),
    /** Empty when the startup consistency check passed. */
    problems: z.array(z.string()),
    /** Plan tokens. */
    quota: z.strictObject({ used: z.number(), cap: z.number(), today: z.number() }),
    /** API money in yuan, from its own ledger. peak: DeepSeek's peak price applies right now. */
    apiSpend: z.strictObject({ todayCny: z.number(), totalCny: z.number(), peak: z.boolean() }),
    /** True when answers come from the built-in script instead of a real model. Show this clearly. */
    scripted: z.boolean(),
  })),

  "books.list": method("read", z.strictObject({}), z.array(Book)),
  "books.create": method("reversible", z.strictObject({ title: z.string().trim().min(1).max(120) }), Book),

  /** Current facts, or the facts as they were at a past revision. */
  "facts.list": method("read", z.strictObject({ bookId, revision: z.int().min(0).optional() }), z.strictObject({ revision: z.int(), entities: z.array(Entity) })),
  "facts.history": method("read", z.strictObject({ bookId, kind: Kinds, id: Id }), z.array(z.strictObject({ version: z.int(), revision: z.int(), body: z.unknown().nullable(), createdAt: z.string() }))),

  "proposals.list": method("read", z.strictObject({ bookId }), z.array(ProposalSummary)),
  /** before is null for a new entity; after is null for a removal. */
  "proposals.get": method("read", z.strictObject({ proposalId }), z.strictObject({
    summary: ProposalSummary, contentHash: z.string(), content: ProposalContent,
    diff: z.array(z.strictObject({ kind: Kinds, id: Id, before: z.unknown().nullable(), after: z.unknown().nullable(), quote: z.string().nullable() })),
    chapterBefore: z.string().nullable(),
    /** Only for proposals written by a job. */
    evidence: z.strictObject({
      jobId: z.string(), citations: z.array(Citation.extend({ stale: z.boolean() })), issues: z.array(Issue), reviews: z.array(Review),
      /** Things the plan needed and no source covers. */
      gaps: z.array(z.string()),
    }).nullable(),
  })),
  /** Validates, then parks the proposal at awaiting_author. Nothing becomes a fact here. */
  "proposals.create": method("reversible", z.strictObject({ bookId, content: ProposalContent }), ProposalSummary),
  /** Re-create a stale proposal on the current revision. Fails with CONFLICT if it touches entities that changed. */
  "proposals.refresh": method("reversible", z.strictObject({ proposalId }), ProposalSummary),
  "proposals.reject": method("reversible", z.strictObject({ proposalId, reason: z.string().max(500) }), ProposalSummary),
  /** contentHash must be the hash the author was shown. Safe to repeat: a second call returns the same commit.
   *  STALE with details.citations: the sources changed after the draft was written; confirm again with acknowledgeStale to accept that.
   *  CONFLICT with details.issues: blocking rules are still broken; confirm again with overrideReason, which is kept with the proposal. */
  "proposals.confirm": method("critical", z.strictObject({ proposalId, contentHash: z.string().length(64), acknowledgeStale: z.boolean().optional(), overrideReason: z.string().trim().min(1).max(500).optional() }), z.strictObject({ revision: z.int(), repeated: z.boolean() })),

  "commits.list": method("read", z.strictObject({ bookId }), z.array(Commit)),
  /** Appends a reversing commit. HUMAN_EDITED if the author changed the chapter after it was committed. */
  "commits.undo": method("critical", z.strictObject({ bookId, revision: z.int().min(1) }), z.strictObject({ revision: z.int(), repeated: z.boolean() })),

  "chapters.list": method("read", z.strictObject({ bookId }), z.array(ChapterRevision.omit({ text: true }).extend({ chars: z.int() }))),
  "chapters.get": method("read", z.strictObject({ bookId, number: z.int().min(1) }), z.strictObject({ current: ChapterRevision, history: z.array(ChapterRevision.omit({ text: true })) })),
  /** The author's own edit: saved at once, never blocked by a proposal. STALE if someone saved after baseRev. */
  "chapters.edit": method("reversible", z.strictObject({ bookId, number: z.int().min(1), baseRev: z.int().min(1), title: z.string().trim().min(1).max(120), text: z.string().min(1).max(200_000) }), ChapterRevision),
  /** Committed chapters written from a setting or reference that has changed since. A reminder; nothing is rewritten. */
  "chapters.affected": method("read", z.strictObject({ bookId }), z.array(z.strictObject({ number: z.int(), title: z.string(), sources: z.array(z.strictObject({ source: SourceKind, id: z.string(), label: z.string(), usedVersion: z.int(), currentVersion: z.int() })) }))),

  "jobs.list": method("read", z.strictObject({ bookId }), z.array(Job)),
  "jobs.get": method("read", z.strictObject({ jobId: z.string() }), z.strictObject({
    job: Job,
    steps: z.array(z.strictObject({ id: z.int(), name: StepName, round: z.int(), status: StepStatus, error: z.string().nullable(), startedAt: z.string(), endedAt: z.string().nullable() })),
    calls: z.array(z.strictObject({
      id: z.int(), step: StepName, backend: z.string(), model: z.string().nullable(), effort: z.string().nullable(), status: z.enum(["sent", "ok", "refused", "failed", "unknown"]),
      /** For the trace: hashes identify the method text and the material without showing them. tuning = version in use. */
      skillHash: z.string(), contextHash: z.string(), tuning: z.int().nullable(),
      estimate: z.int(), charged: z.int(), input: z.int().nullable(), output: z.int().nullable(), cacheRead: z.int().nullable(), cacheWrite: z.int().nullable(),
      /** Part of output, not on top of it. null = the backend does not say. */
      thinking: z.int().nullable(),
      /** null = a plan backend. While "sent" or "unknown" it is the worst case; after "ok" the price of the reported usage. */
      costCny: z.number().nullable(),
      durationMs: z.int().nullable(), error: z.string().nullable(), startedAt: z.string(),
    })),
    plan: z.unknown().nullable(),
    context: z.strictObject({ tokens: z.int(), budget: z.int(), included: z.array(z.strictObject({ label: z.string(), protected: z.boolean() })), omitted: z.array(z.string()), gaps: z.array(z.string()) }).nullable(),
    /** Latest text, available as soon as drafting ends. */
    draft: z.strictObject({ title: z.string(), text: z.string() }).nullable(),
    issues: z.array(Issue), reviews: z.array(Review),
  })),
  /** Returns at once; follow the "jobs" events. One unfinished job per book, and the previous job's proposal must be decided first. */
  "jobs.start": method("external", z.strictObject({ bookId, spec: JobSpec }), Job),
  /** Continue from the last finished step. Finished work is reused, not paid for again. */
  "jobs.resume": method("external", z.strictObject({ jobId: z.string(), acknowledgeUnknown: z.boolean().optional() }), Job),
  /** Stop a running job; it can be resumed. */
  "jobs.stop": method("reversible", z.strictObject({ jobId: z.string() }), Job),
  /** Give up on an interrupted or failed job. */
  "jobs.discard": method("reversible", z.strictObject({ jobId: z.string() }), Job),

  /** Reference material: quoted to the model, never a fact. bookId null = for every book. */
  "references.list": method("read", z.strictObject({ bookId }), z.array(Reference)),
  "references.get": method("read", z.strictObject({ id: z.string() }), Reference.extend({ text: z.string() })),
  /** Without id: new. With id: a new version. */
  "references.save": method("reversible", z.strictObject({ id: z.string().optional(), bookId: bookId.nullable(), title: z.string().trim().min(1).max(120), text: z.string().trim().min(1).max(200_000) }), Reference),
  "references.remove": method("reversible", z.strictObject({ id: z.string() }), z.strictObject({ removed: z.literal(true) })),

  "settings.get": method("read", z.strictObject({}), Settings),
  "settings.set": method("critical", Settings, Settings),

  /** Answered by the main process. Keys are encrypted with the macOS keychain and never reach the database or the window again. */
  "keys.status": method("read", z.strictObject({}), KeyStatus),
  "keys.set": method("critical", z.strictObject({ provider: ApiProvider, key: z.string().trim().regex(/^[\x21-\x7e]{16,512}$/, "key 格式不对：应是一整串没有空格的英文字符") }), KeyStatus),
  "keys.remove": method("critical", z.strictObject({ provider: ApiProvider }), KeyStatus),
  /** Runs in the engine with the saved key fetched once from main; records honest cost in the API ledger. */
  "keys.test": method("external", z.strictObject({ provider: ApiProvider }), KeyTestResult),

  "preferences.list": method("read", z.strictObject({}), z.array(Preference)),
  /** The author states a rule: confirmed at once, replacing a confirmed rule about the same thing. */
  "preferences.add": method("critical", z.strictObject({ rule: PreferenceRule }), Preference),
  "preferences.decide": method("critical", z.strictObject({ id: z.int(), decision: z.enum(["confirm", "reject"]) }), Preference),

  "evals.cases": method("read", z.strictObject({}), z.strictObject({ casesHash: z.string(), cases: z.array(z.strictObject({ id: z.string(), title: z.string(), group: EvalGroup, stage: EvalStage })) })),
  "evals.list": method("read", z.strictObject({}), z.array(EvalRun)),
  "evals.get": method("read", z.strictObject({ id: z.int() }), z.strictObject({ run: EvalRun, results: z.array(EvalResult), /** kind "replay": what re-reading a confirmed chapter would do to each character's notes. */
    replay: z.array(z.strictObject({ name: z.string(), before: z.string(), after: z.string(), backgroundKept: z.boolean() })).nullable() })),
  /** One run at a time. Returns at once; follow the "evals" events. Stays within the same limits as one chapter. */
  "evals.run": method("external", z.strictObject({ groups: z.array(EvalGroup).min(1), rounds: z.int().min(1).max(3), choice: StageChoice }), EvalRun),
  /** Registers a confirmed chapter again from the facts as they were before it. Writes nothing to the book. */
  "evals.replay": method("external", z.strictObject({ bookId, chapter: z.int().min(1), choice: StageChoice }), EvalRun),
  /** Needs a finished run of all four groups with three rounds. Proposes one small patch for the earliest failing step, then runs everything again with it. */
  "evals.improve": method("external", z.strictObject({ baselineRunId: z.int() }), EvalRun),
  "evals.stop": method("reversible", z.strictObject({}), z.strictObject({ stopping: z.boolean() })),

  "tuning.list": method("read", z.strictObject({}), z.array(TuningVersion)),
  /** approve is refused unless gate.problems is empty. Jobs started or resumed from now on use it. */
  "tuning.decide": method("critical", z.strictObject({ id: z.int(), decision: z.enum(["approve", "reject"]) }), TuningVersion),
  /** Back to a version that was active before. */
  "tuning.rollback": method("critical", z.strictObject({ id: z.int() }), TuningVersion),

  "judge.samples": method("read", z.strictObject({}), z.strictObject({
    samples: z.array(JudgeSample),
    /** Until ready is true the judge is only for reference. exact = same score as the author; opposite = 0 against 2. */
    calibration: z.strictObject({ labelled: z.int(), compared: z.int(), exact: z.int(), opposite: z.int(), ready: z.boolean(), needed: z.string() }),
  })),
  "judge.text": method("read", z.strictObject({ id: z.int() }), z.strictObject({ text: z.string() })),
  "judge.add": method("reversible", z.strictObject({ title: z.string().trim().min(1).max(120), text: z.string().trim().min(200).max(20_000), writer: JudgeSample.shape.writer }), JudgeSample),
  "judge.label": method("critical", z.strictObject({ id: z.int(), score: Score }), JudgeSample),
  /** Scores every labelled sample not written by the same service. */
  "judge.run": method("external", z.strictObject({ choice: StageChoice }), EvalRun),
} as const;

export type Method = keyof typeof requests;
export type Level = (typeof requests)[Method]["level"];
export type Input<M extends Method> = z.input<(typeof requests)[M]["input"]>;
export type Output<M extends Method> = z.output<(typeof requests)[M]["output"]>;
export const isMethod = (value: unknown): value is Method => typeof value === "string" && Object.hasOwn(requests, value);

export const ERROR_CODES = [
  "INVALID",          // input or proposal content is wrong; details.problems lists why
  "NOT_FOUND",
  "FORBIDDEN",        // a step tried an author-only action
  "NOT_AWAITING",     // the proposal is not waiting for the author (details.status)
  "HASH_MISMATCH",    // content differs from what the author saw: reload and review again
  "STALE",            // facts or chapter moved on; refresh the proposal or reload the chapter
  "CONFLICT",         // refresh impossible; details.problems lists the entities
  "HUMAN_EDITED",     // undo blocked; details = { committed, current } chapter texts
  "NOT_LATEST",       // only the latest un-reverted commit can be undone (details.revision)
  "ENGINE_RESTARTED", // the engine stopped mid-request; reload. confirm and undo are safe to repeat
  "KEY_STORE",        // the keychain refused to save or open a key; nothing was saved
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export interface ArcFailure { code: ErrorCode; message: string; details?: Record<string, unknown> }
export type Result<T> = { ok: true; value: T } | { ok: false; error: ArcFailure };

/** Sent after anything changes. bookId is absent for cross-book data. Reload what you show. */
export const ChangeEvent = z.strictObject({ topic: z.enum(["books", "facts", "proposals", "chapters", "preferences", "engine", "jobs", "references", "settings", "keys", "evals"]), bookId: z.string().optional() });
export type ChangeEvent = z.infer<typeof ChangeEvent>;

export type EngineRequest = { id: number; method: Method; input: unknown };
/** Main → engine. The engine is told which keys exist, and gets a key only as the answer to its own request, one call at a time. */
export type KeyMessage = { keys: KeyStatus } | { keyReply: number; key: string | null; error?: string };
export type EngineMessage = { ready: true } | { event: ChangeEvent } | { keyRequest: number; provider: ApiProvider } | ({ id: number } & Result<unknown>);

/** window.arc: never throws for expected failures, so error codes survive the context bridge. */
export interface ArcApi {
  request<M extends Method>(method: M, input: Input<M>): Promise<Result<Output<M>>>;
  onChange(listener: (event: ChangeEvent) => void): () => void;
}
export type { ChapterDraft, Change, ProposalContent };

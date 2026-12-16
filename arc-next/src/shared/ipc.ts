import { z } from "zod";
import { ApiProvider, bodies, Change, ChapterDraft, Citation, Id, Issue, JobSpec, JobStatus, KINDS, PreferenceRule, PreferenceStatus, ProposalContent, ProposalStatus, Review, Settings, SourceKind, StepName, StepStatus, type Kind } from "./domain.ts";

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
const Reference = z.strictObject({ id: z.string(), bookId: z.string().nullable(), title: z.string(), version: z.int(), chars: z.int(), updatedAt: z.string() });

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

  "preferences.list": method("read", z.strictObject({}), z.array(Preference)),
  /** The author states a rule: confirmed at once, replacing a confirmed rule about the same thing. */
  "preferences.add": method("critical", z.strictObject({ rule: PreferenceRule }), Preference),
  "preferences.decide": method("critical", z.strictObject({ id: z.int(), decision: z.enum(["confirm", "reject"]) }), Preference),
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
export const ChangeEvent = z.strictObject({ topic: z.enum(["books", "facts", "proposals", "chapters", "preferences", "engine", "jobs", "references", "settings", "keys"]), bookId: z.string().optional() });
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

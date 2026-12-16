import { z } from "zod";
import { bodies, Change, ChapterDraft, Id, KINDS, PreferenceRule, PreferenceStatus, ProposalContent, ProposalStatus, type Kind } from "./domain.ts";

/**
 * UI ↔ engine contract. Both directions are validated.
 * level: read | reversible (drafts, candidates, author's own text) | critical (changes trusted facts; author only).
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

const method = <L extends "read" | "reversible" | "critical", I extends z.ZodType, O extends z.ZodType>(level: L, input: I, output: O) => ({ level, input, output });
const bookId = z.string().min(1).max(64), proposalId = z.string().min(1).max(64);

export const requests = {
  "engine.status": method("read", z.strictObject({}), z.strictObject({
    schemaVersion: z.int(), sqlite: z.string(), node: z.string(), skills: z.int(), guardsActive: z.boolean(),
    /** Empty when the startup consistency check passed. */
    problems: z.array(z.string()),
    quota: z.strictObject({ used: z.number(), cap: z.number() }),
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
  })),
  /** Validates, then parks the proposal at awaiting_author. Nothing becomes a fact here. */
  "proposals.create": method("reversible", z.strictObject({ bookId, content: ProposalContent }), ProposalSummary),
  /** Re-create a stale proposal on the current revision. Fails with CONFLICT if it touches entities that changed. */
  "proposals.refresh": method("reversible", z.strictObject({ proposalId }), ProposalSummary),
  "proposals.reject": method("reversible", z.strictObject({ proposalId, reason: z.string().max(500) }), ProposalSummary),
  /** contentHash must be the hash the author was shown. Safe to repeat: a second call returns the same commit. */
  "proposals.confirm": method("critical", z.strictObject({ proposalId, contentHash: z.string().length(64) }), z.strictObject({ revision: z.int(), repeated: z.boolean() })),

  "commits.list": method("read", z.strictObject({ bookId }), z.array(Commit)),
  /** Appends a reversing commit. HUMAN_EDITED if the author changed the chapter after it was committed. */
  "commits.undo": method("critical", z.strictObject({ bookId, revision: z.int().min(1) }), z.strictObject({ revision: z.int(), repeated: z.boolean() })),

  "chapters.list": method("read", z.strictObject({ bookId }), z.array(ChapterRevision.omit({ text: true }).extend({ chars: z.int() }))),
  "chapters.get": method("read", z.strictObject({ bookId, number: z.int().min(1) }), z.strictObject({ current: ChapterRevision, history: z.array(ChapterRevision.omit({ text: true })) })),
  /** The author's own edit: saved at once, never blocked by a proposal. STALE if someone saved after baseRev. */
  "chapters.edit": method("reversible", z.strictObject({ bookId, number: z.int().min(1), baseRev: z.int().min(1), title: z.string().trim().min(1).max(120), text: z.string().min(1).max(200_000) }), ChapterRevision),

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
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export interface ArcFailure { code: ErrorCode; message: string; details?: Record<string, unknown> }
export type Result<T> = { ok: true; value: T } | { ok: false; error: ArcFailure };

/** Sent after anything changes. bookId is absent for cross-book data. Reload what you show. */
export const ChangeEvent = z.strictObject({ topic: z.enum(["books", "facts", "proposals", "chapters", "preferences", "engine"]), bookId: z.string().optional() });
export type ChangeEvent = z.infer<typeof ChangeEvent>;

export type EngineRequest = { id: number; method: Method; input: unknown };
export type EngineMessage = { ready: true } | { event: ChangeEvent } | ({ id: number } & Result<unknown>);

/** window.arc: never throws for expected failures, so error codes survive the context bridge. */
export interface ArcApi {
  request<M extends Method>(method: M, input: Input<M>): Promise<Result<Output<M>>>;
  onChange(listener: (event: ChangeEvent) => void): () => void;
}
export type { ChapterDraft, Change, ProposalContent };

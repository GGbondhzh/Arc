import { z } from "zod";

/** Shared by engine and UI. Story facts are typed entities; every change goes through a proposal. */
export const Id = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/, "id 只能用小写字母、数字、- 和 _，且以字母开头");
const text = (max: number) => z.string().trim().min(1, "不能为空").max(max);
const chapter = z.int().min(0).max(9999);

export const HookStatus = z.enum(["open", "progressing", "deferred", "resolved", "superseded"]);

export const bodies = {
  character: z.strictObject({ name: text(80), traits: z.array(text(120)).max(30), notes: z.string().max(4000) }),
  setting: z.strictObject({ title: text(120), body: text(8000), keywords: z.array(text(40)).max(30) }),
  secret: z.strictObject({ description: text(2000) }),
  /** A character knows a secret from this chapter on. */
  knowledge: z.strictObject({ characterId: Id, secretId: Id, sinceChapter: chapter }),
  item: z.strictObject({ name: text(80), holderId: Id.nullable() }),
  /** note is required when a hook is deferred or superseded: the author's reason. */
  hook: z.strictObject({ description: text(1000), status: HookStatus, plantedChapter: chapter, dueByChapter: chapter.nullable(), note: z.string().max(1000) }),
  event: z.strictObject({ day: z.int(), chapter, description: text(1000), flashback: z.boolean() }),
  fact: z.strictObject({ subject: text(120), predicate: text(120), object: text(1000), fromChapter: chapter, untilChapter: chapter.nullable() }),
  summary: z.strictObject({ chapter, events: text(4000), changes: z.string().max(4000) }),
};
export type Kind = keyof typeof bodies;
export type Body<K extends Kind = Kind> = z.infer<(typeof bodies)[K]>;
export const KINDS = Object.keys(bodies) as Kind[];

/**
 * One entity change. body null removes the entity.
 * expectVersion is the version the proposer saw (0 = does not exist yet).
 */
const change = <K extends Kind, B extends z.ZodType>(kind: K, body: B) => z.strictObject({
  kind: z.literal(kind), id: Id, expectVersion: z.int().min(0),
  body: body.nullable(), quote: z.string().max(2000).optional(),
});
export const Change = z.discriminatedUnion("kind", [
  change("character", bodies.character), change("setting", bodies.setting), change("secret", bodies.secret), change("knowledge", bodies.knowledge), change("item", bodies.item),
  change("hook", bodies.hook), change("event", bodies.event), change("fact", bodies.fact), change("summary", bodies.summary),
]);
export type Change = z.infer<typeof Change>;

export const ChapterDraft = z.strictObject({
  number: z.int().min(1).max(9999), title: text(120),
  /** null only inside an undo, when the chapter did not exist before. */
  text: z.string().min(1).max(200_000).nullable(),
  /** Chapter revision the proposer saw (0 = new chapter). */
  baseRev: z.int().min(0),
});
export type ChapterDraft = z.infer<typeof ChapterDraft>;

export const ProposalContent = z.strictObject({
  title: text(200), changes: z.array(Change).max(300), chapter: ChapterDraft.nullable(),
});
export type ProposalContent = z.infer<typeof ProposalContent>;

export const ProposalStatus = z.enum(["draft", "verified", "awaiting_author", "confirmed", "committed", "reverted", "rejected", "stale"]);
export type ProposalStatus = z.infer<typeof ProposalStatus>;

/** Author preferences span books and never mix with story facts. */
export const PreferenceRule = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("avoid_word"), word: text(20) }),
  z.strictObject({ type: z.literal("max_sentence"), chars: z.int().min(10).max(500) }),
  z.strictObject({ type: z.literal("style"), topic: text(40), instruction: text(400) }),
]);
export type PreferenceRule = z.infer<typeof PreferenceRule>;
export const PreferenceStatus = z.enum(["candidate", "confirmed", "rejected", "superseded"]);

// ── writing jobs (R2) ────────────────────────────────────────────────────────
export const JobSpec = z.discriminatedUnion("kind", [
  /** Builds the book's premise, rules, volumes, cast and opening hooks. Once per book. */
  z.strictObject({ kind: z.literal("foundation"), premise: text(4000), chapters: z.int().min(3).max(2000) }),
  /** Writes the next chapter. instruction is the author's direction for it and may be empty. */
  z.strictObject({ kind: z.literal("chapter"), instruction: z.string().max(4000), targetChars: z.int().min(300).max(8000) }),
]);
export type JobSpec = z.infer<typeof JobSpec>;
/** running → ready, or → interrupted / failed (both can be resumed), or → cancelled. */
export const JobStatus = z.enum(["running", "interrupted", "failed", "ready", "cancelled"]);
export type JobStatus = z.infer<typeof JobStatus>;
export const StepName = z.enum(["foundation.frame", "foundation.cast", "plan", "context", "draft", "extract", "verify", "revise", "propose"]);
export type StepName = z.infer<typeof StepName>;
/** outcome_unknown: a model call was sent and its answer was lost. It is never sent again without the author saying so. */
export const StepStatus = z.enum(["running", "done", "failed", "interrupted", "outcome_unknown"]);
export type StepStatus = z.infer<typeof StepStatus>;

/** should_fix starts one revision; what is still there afterwards is shown to the author. */
export const Issue = z.strictObject({ level: z.enum(["should_fix", "note"]), code: z.string(), message: z.string(), quote: z.string().nullable() });
export type Issue = z.infer<typeof Issue>;

/** What a model step was shown. A citation goes stale when its source gets a newer version. */
export const SourceKind = z.enum(["entity", "chapter", "reference", "preference"]);
export const Citation = z.strictObject({ source: SourceKind, id: z.string(), version: z.int(), hash: z.string().length(64), label: z.string() });
export type Citation = z.infer<typeof Citation>;

export const Settings = z.strictObject({
  /** Switched only by the author, never automatically. */
  backend: z.enum(["claude", "agy"]),
  effort: z.enum(["low", "medium", "high"]),
  /** Worst-case tokens checked before every call; a call that does not fit is not sent. */
  limits: z.strictObject({ call: z.int().min(5_000).max(400_000), job: z.int().min(10_000).max(1_000_000), day: z.int().min(10_000).max(2_000_000) }),
  contextTokens: z.int().min(2_000).max(60_000),
});
export type Settings = z.infer<typeof Settings>;
export const DEFAULT_SETTINGS: Settings = { backend: "claude", effort: "medium", limits: { call: 150_000, job: 250_000, day: 600_000 }, contextTokens: 14_000 };

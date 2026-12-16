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
  z.strictObject({ kind: z.literal("chapter"), instruction: z.string().max(4000), targetChars: z.int().min(300).max(8000),
    /** Left out: the setting decides. The job shows the one it uses. */
    language: z.enum(["zh", "en-zh"]).optional() }),
]);
export type JobSpec = z.infer<typeof JobSpec>;
/** running → ready, or → interrupted / failed (both can be resumed), or → cancelled. */
export const JobStatus = z.enum(["running", "interrupted", "failed", "ready", "cancelled"]);
export type JobStatus = z.infer<typeof JobStatus>;
export const StepName = z.enum(["foundation.frame", "foundation.cast", "localize", "plan", "context", "draft", "extract", "verify", "revise",
  "review.character", "review.hook", "review.timeline", "review.style", "propose"]);
export type StepName = z.infer<typeof StepName>;
/** outcome_unknown: a model call was sent and its answer was lost. It is never sent again without the author saying so. */
export const StepStatus = z.enum(["running", "done", "failed", "interrupted", "outcome_unknown"]);
export type StepStatus = z.infer<typeof StepStatus>;

/** The four review dimensions. Rules run first and may block; model reviewers only advise (R3). */
export const Dimension = z.enum(["character", "hook", "timeline", "style"]);
export type Dimension = z.infer<typeof Dimension>;
/**
 * block: confirming needs the author's written reason. should_fix: worth changing. note: for information.
 * Rules decide level; a model finding is at most should_fix and never blocks.
 */
export const Issue = z.strictObject({
  level: z.enum(["block", "should_fix", "note"]), code: z.string(), message: z.string(), quote: z.string().nullable(),
  dimension: Dimension.default("style"), source: z.enum(["rule", "model"]).default("rule"),
  /** The fact it is about, e.g. "secret/royal_orphan". */
  fact: z.string().nullable().default(null),
});
export type Issue = z.infer<typeof Issue>;
/** unverified is not a pass: the reviewer failed, and reason says why. discarded counts findings whose quote is not in the text. */
export const Review = z.strictObject({ dimension: Dimension, status: z.enum(["checked", "unverified"]), reason: z.string().nullable(), findings: z.int(), discarded: z.int() });
export type Review = z.infer<typeof Review>;

/** What a model step was shown. A citation goes stale when its source gets a newer version. */
export const SourceKind = z.enum(["entity", "chapter", "reference", "preference"]);
export const Citation = z.strictObject({ source: SourceKind, id: z.string(), version: z.int(), hash: z.string().length(64), label: z.string() });
export type Citation = z.infer<typeof Citation>;

/** zh: everything in Chinese. en-zh: English instructions, method and settings plus a Chinese name table; the prose is written directly in Chinese. */
export const Language = z.enum(["zh", "en-zh"]);
export type Language = z.infer<typeof Language>;
/** api is a reserved place: choosing it is refused until it is built. */
export const BackendName = z.enum(["claude", "agy", "deepseek-flash", "deepseek-v4-pro", "gemini-3.5-flash-lite", "gemini-3.8-flash"]);
export type BackendName = z.infer<typeof BackendName>;
export const Effort = z.enum(["low", "medium", "high", "max"]);
export type Effort = z.infer<typeof Effort>;
/** Whose API key a backend needs. */
export const ApiProvider = z.enum(["deepseek", "gemini"]);
export type ApiProvider = z.infer<typeof ApiProvider>;
export interface BackendInfo {
  label: string;
  /** plan: the CLI's subscription, counted in tokens. api: the author's own key, counted in yuan. The two are never added up. */
  billing: "plan" | "api"; provider: ApiProvider | null;
  /** Only these can be saved. A level the service would silently turn into another one is not offered. */
  efforts: readonly [Effort, ...Effort[]];
  /** Must be visible wherever the backend can be chosen. */
  note: string | null;
}
const GEMINI_NOTE = "按免费层记 0 元。免费层会把你发送的内容用于改进 Google 的产品；如果你的 key 开通了付费，实际费用以 Google 后台为准。";
const planEfforts = ["low", "medium", "high"] as const, deepseekEfforts = ["low", "high", "max"] as const;
export const BACKENDS: Record<BackendName, BackendInfo> = {
  claude: { label: "Claude（套餐）", billing: "plan", provider: null, efforts: planEfforts, note: null },
  agy: { label: "agy（套餐）", billing: "plan", provider: null, efforts: planEfforts, note: null },
  "deepseek-flash": { label: "DeepSeek Flash（API）", billing: "api", provider: "deepseek", efforts: deepseekEfforts, note: null },
  "deepseek-v4-pro": { label: "DeepSeek V4 Pro（API）", billing: "api", provider: "deepseek", efforts: deepseekEfforts, note: null },
  "gemini-3.5-flash-lite": { label: "Gemini 3.5 Flash-Lite（API）", billing: "api", provider: "gemini", efforts: planEfforts, note: GEMINI_NOTE },
  "gemini-3.8-flash": { label: "Gemini 3.8 Flash（API）", billing: "api", provider: "gemini", efforts: planEfforts, note: GEMINI_NOTE },
};
/** What to select after the author switches backend: the same level if it exists there, otherwise the lowest. Never silently a dearer one. */
export const effortFor = (backend: BackendName, effort: Effort): Effort => BACKENDS[backend].efforts.includes(effort) ? effort : BACKENDS[backend].efforts[0];
/** Every stage that calls a model. review covers the four parallel reviewers; localize turns changed settings into English for en-zh. */
export const STAGES = ["foundation.frame", "foundation.cast", "localize", "plan", "draft", "extract", "revise", "review"] as const;
export type Stage = (typeof STAGES)[number];
const StageChoice = z.strictObject({ backend: BackendName, effort: Effort })
  .refine((c) => BACKENDS[c.backend].efforts.includes(c.effort), { error: "这个后端没有这个思考档位", path: ["effort"] });
export type StageChoice = z.infer<typeof StageChoice>;

export const Settings = z.strictObject({
  /** Used by jobs started from now on; a running job keeps the language it started with. */
  language: Language,
  /** Switched only by the author, never automatically. */
  stages: z.strictObject({
    "foundation.frame": StageChoice, "foundation.cast": StageChoice, localize: StageChoice, plan: StageChoice,
    draft: StageChoice, extract: StageChoice, revise: StageChoice, review: StageChoice,
  }),
  /** Plan backends only. Worst-case tokens checked before every call; a call that does not fit is not sent. */
  limits: z.strictObject({ call: z.int().min(5_000).max(400_000), job: z.int().min(10_000).max(1_000_000), day: z.int().min(10_000).max(2_000_000) }),
  contextTokens: z.int().min(2_000).max(60_000),
  /** API backends only, in yuan. The worst-case price is checked before every call. job covers one chapter (or one foundation). 0 allows only calls that cost nothing. */
  api: z.strictObject({ jobCny: z.number().min(0).max(1_000), dayCny: z.number().min(0).max(10_000), cnyPerUsd: z.number().min(1).max(20) }),
});
export type Settings = z.infer<typeof Settings>;
const medium: StageChoice = { backend: "claude", effort: "medium" }, low: StageChoice = { backend: "claude", effort: "low" };
/** Medium where the result is prose or steers the book; low where the work is registering, translating or checking. */
export const DEFAULT_SETTINGS: Settings = {
  language: "en-zh",
  stages: { "foundation.frame": medium, "foundation.cast": medium, localize: low, plan: medium, draft: medium, extract: low, revise: medium, review: low },
  limits: { call: 150_000, job: 350_000, day: 600_000 }, contextTokens: 20_000,
  api: { jobCny: 5, dayCny: 20, cnyPerUsd: 7.2 },
};

// ── evaluation and self-improvement ──────────────────────────────────────────

/**
 * regression: must keep passing. backlog: known weak spots, never blocks. safety: must pass three rounds in a row.
 * holdout: the improver is never shown these, only how many passed.
 */
export const EvalGroup = z.enum(["regression", "backlog", "safety", "holdout"]);
export type EvalGroup = z.infer<typeof EvalGroup>;
/** The steps a case can exercise, in pipeline order. "host" is our own code and calls no model. */
export const EvalStage = z.enum(["host", "extract", "review"]);
export type EvalStage = z.infer<typeof EvalStage>;
export { StageChoice };

/** Everything self-improvement may touch. Triggers, proposal rules, blocking rules and the cases themselves are not expressible here. */
export const Patch = z.discriminatedUnion("target", [
  /** Added to the end of that step's instructions. An empty text removes it. */
  z.strictObject({ target: z.literal("note"), stage: z.enum(["extract", "review"]), text: z.string().trim().max(400) }),
  /** Which InkOS files the step reads; only files the app ships. */
  z.strictObject({ target: z.literal("skills"), stage: z.enum(["extract", "review"]), files: z.array(z.string().max(120)).min(1).max(3) }),
  z.strictObject({ target: z.literal("recall"), maxPassages: z.int().min(0).max(16) }),
]);
export type Patch = z.infer<typeof Patch>;
export const Tuning = z.strictObject({
  notes: z.strictObject({ extract: z.string(), review: z.string() }),
  /** null = the app's own assignment. */
  skills: z.strictObject({ extract: z.array(z.string()).nullable(), review: z.array(z.string()).nullable() }),
  maxPassages: z.int(),
});
export type Tuning = z.infer<typeof Tuning>;
export const DEFAULT_TUNING: Tuning = { notes: { extract: "", review: "" }, skills: { extract: null, review: null }, maxPassages: 8 };
/** 0 = cannot be used, 1 = needs changes, 2 = could be used as it is. */
export const Score = z.union([z.literal(0), z.literal(1), z.literal(2)]);
export type Score = z.infer<typeof Score>;

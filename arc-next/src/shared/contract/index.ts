import { z } from "zod";
import { booksMethods } from "./books.ts";
import { chaptersMethods } from "./chapters.ts";
import { commitsMethods } from "./commits.ts";
import type { MethodGroup } from "./define.ts";
import { engineMethods } from "./engine.ts";
import { evalsMethods } from "./evals.ts";
import { factsMethods } from "./facts.ts";
import { jobsMethods } from "./jobs.ts";
import { judgeMethods } from "./judge.ts";
import { keysMethods } from "./keys.ts";
import { marketMethods } from "./market.ts";
import { worksMethods } from "./works.ts";
import { preferencesMethods } from "./preferences.ts";
import { proposalsMethods } from "./proposals.ts";
import { referencesMethods } from "./references.ts";
import { settingsMethods } from "./settings.ts";
import { TOPICS } from "./topics.ts";
import { tuningMethods } from "./tuning.ts";

export const requests = {
  ...engineMethods,
  ...booksMethods,
  ...factsMethods,
  ...proposalsMethods,
  ...commitsMethods,
  ...chaptersMethods,
  ...jobsMethods,
  ...referencesMethods,
  ...settingsMethods,
  ...keysMethods,
  ...preferencesMethods,
  ...evalsMethods,
  ...tuningMethods,
  ...judgeMethods,
  ...marketMethods,
  ...worksMethods,
} as const satisfies MethodGroup<string>;

export type Requests = typeof requests;
export type Method = keyof Requests;
export type Area = Method extends `${infer A}.${string}` ? A : never;
export type MethodsOf<A extends Area> = Extract<Method, `${A}.${string}`>;
export type Level = Requests[Method]["level"];
export type Input<M extends Method> = z.input<Requests[M]["input"]>;
export type Output<M extends Method> = z.output<Requests[M]["output"]>;
export type EngineMethod = { [M in Method]: Requests[M]["host"] extends "engine" ? M : never }[Method];
export type MainMethod = Exclude<Method, EngineMethod>;
export type Reply<M extends Method> = Requests[M]["async"] extends true ? Promise<Output<M>> : Output<M>;
export const isMethod = (value: unknown): value is Method => typeof value === "string" && Object.hasOwn(requests, value);
export const methodsOf = <A extends Area>(area: A): MethodsOf<A>[] => (Object.keys(requests) as Method[]).filter((m): m is MethodsOf<A> => m.startsWith(`${area}.`));

export const ERROR_CODES = [
  "INVALID",
  "NOT_FOUND",
  "FORBIDDEN",
  "NOT_AWAITING",
  "HASH_MISMATCH",
  "STALE",
  "CONFLICT",
  "HUMAN_EDITED",
  "NOT_LATEST",
  "ENGINE_RESTARTED",
  "KEY_STORE",
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export interface ArcFailure { code: ErrorCode; message: string; details?: Record<string, unknown> }
export type Result<T> = { ok: true; value: T } | { ok: false; error: ArcFailure };

export const ChangeEvent = z.strictObject({ topic: z.enum(TOPICS), bookId: z.string().optional() });
export type ChangeEvent = z.infer<typeof ChangeEvent>;

export interface ArcApi {
  request<M extends Method>(method: M, input: Input<M>): Promise<Result<Output<M>>>;
  onChange(listener: (event: ChangeEvent) => void): () => void;
}

export const invalidInput = (issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>) =>
  ({ problems: issues.map((i) => `${i.path.map(String).join(".")}: ${i.message}`) });

export { Book } from "./books.ts";
export { ChapterRevision } from "./chapters.ts";
export { Commit } from "./commits.ts";
export { EngineStatus } from "./engine.ts";
export { EvalRun } from "./evals.ts";
export { Entity, Kinds } from "./facts.ts";
export { Job } from "./jobs.ts";
export { JudgeIssue, JudgeSample } from "./judge.ts";
export { KeyStatus, KeyTestErrorKind, KeyTestResult } from "./keys.ts";
export { MarketChart, MarketCheck, MarketEntry, MarketFindings, MarketOrigin, MarketReport, MarketReportSummary, MarketScope, MarketSource, MarketSourceDetail, MarketTier } from "./market.ts";
export { Preference } from "./preferences.ts";
export { ProposalSummary } from "./proposals.ts";
export { Reference } from "./references.ts";
export { TuningVersion } from "./tuning.ts";
export { WorkCardKey, WorkCards, WorkCheck, WorkEvidence, WorkProfile, WorkProfileSummary, WorkStats } from "./works.ts";
export type { Host, MethodSpec } from "./define.ts";
export { TOPICS, type Topic } from "./topics.ts";

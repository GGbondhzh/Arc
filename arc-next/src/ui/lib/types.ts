import type {
  ApiProvider,
  BackendName,
  Dimension,
  Effort,
  EvalGroup,
  EvalStage,
  Language,
  Patch,
  Review,
  Score,
  Settings,
  Stage,
  StageChoice,
} from "../../shared/domain.ts";
import type { EvalRun, KeyStatus, KeyTestErrorKind, KeyTestResult, Output } from "../../shared/ipc.ts";

export type Book = Output<"books.list">[number];
export type ProposalSummary = Output<"proposals.list">[number];
export type ProposalDetail = Output<"proposals.get">;
export type CommitItem = Output<"commits.list">[number];
export type ChapterListItem = Output<"chapters.list">[number];
export type ChapterDetail = Output<"chapters.get">;
export type AffectedChapter = Output<"chapters.affected">[number];
export type PreferenceItem = Output<"preferences.list">[number];
export type FactHistoryItem = Output<"facts.history">[number];
export type EngineStatus = Output<"engine.status">;
export type JobItem = Output<"jobs.list">[number];
export type JobDetail = Output<"jobs.get">;
export type ReferenceItem = Output<"references.list">[number];
export type ReferenceDetail = Output<"references.get">;
export type EvalCasesResponse = Output<"evals.cases">;
export type EvalDetail = Output<"evals.get">;
export type EvalResultItem = EvalDetail["results"][number];
export type TuningVersion = Output<"tuning.list">[number];
export type JudgeSamplesResponse = Output<"judge.samples">;
export type JudgeSample = JudgeSamplesResponse["samples"][number];
export type JudgeIssue = NonNullable<JudgeSample["judged"]>["issues"][number];
export type {
  ApiProvider,
  BackendName,
  Dimension,
  Effort,
  EvalGroup,
  EvalRun,
  EvalStage,
  KeyStatus,
  KeyTestErrorKind,
  KeyTestResult,
  Language,
  Patch,
  Review,
  Score,
  Settings,
  Stage,
  StageChoice,
};

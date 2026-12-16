// Arc core loop (Arc fork of InkOS). See docs/arc/ARCHITECTURE_MAPPING.md.
export { ArcError, hashValue, stableStringify } from "./hash.js";
export { arcPaths } from "./paths.js";
export {
  type Character, type Setting, type Secret, type Hook, type TimelineEvent, type StoryTruth, type TruthOp,
  StoryTruthSchema, TruthOpSchema, emptyTruth, initTruth, loadTruth, applyTruthOps, truthHash, persistTruth,
} from "./truth.js";
export { type Preference, type StyleRules, AuthorMemory, styleRulesFrom } from "./author-memory.js";
export { type SettingCitation, type CitationStatus, citeSetting, citationStatus, staleCitations, searchSettings } from "./citation.js";
export {
  type AuditDimension, type AuditSeverity, type AuditIssue, type AuditReport, type ChapterDraft, type DraftClaims,
  type AuditConfig, type SemanticReviewer, DEFAULT_AUDIT_CONFIG, auditDraftDeterministic, runAudit, blockingIssues,
} from "./audit.js";
export { type ProposalStatus, type Actor, type ChapterProposal, ProposalStore, canTransition, renderChapter } from "./proposal.js";
export { type ArcToolTier, tierForAction, listArcTools, toolsForCaller, invokeArcTool } from "./tools.js";
export { type ChapterTrace, type ChapterBudget, type TokenUsage, ChapterTracer, ArcBudgetExceeded, loadChapterTrace } from "./trace.js";
export { type ArcModel, type ArcModelContext, type ScriptedChapter, ScriptedArcModel } from "./model.js";
export { type ChapterStage, type ChapterJob, type ChapterJobDeps, runChapterJob, decideChapter, loadChapterJob, continueAfterAuthorDecision, NO_MODEL } from "./chapter-job.js";
export { type ConsistencyCase, consistencyCases, sampleTruth } from "./eval/cases.js";
export { type ArcJudge, type JudgeVerdict, type EvalRun, runConsistencyEval, recordRegressions, loadRegressionSet, fakeJudge } from "./eval/consistency.js";
export { type ArcTunableConfig, type ArcPatch, type PromotionDecision, DEFAULT_TUNABLE_CONFIG, applyPatch, evaluatePatch, editablePatchPaths, LOCKED_SURFACES } from "./eval/rsi.js";
export { type DemoSummary, runArcDemo, demoScript } from "./demo.js";
export { type TruthDiffEntry, type RevertBlockReason, listChapterJobs, previewTruthOpsDiff, checkRevertEligibility, draftWordCount } from "./inspect.js";
export { type ChapterJobResult, type ChapterJobStatus } from "./chapter-job.js";
export { type ArcTextCompleter, type InkOSArcModelDeps, createInkOSArcModel, resolveArcModelForProject, resolveArcCompleterForProject, probeArcModelBackend, redactSecretLikeText, toArcModelError, toArcUsage, parseExtraction, parseJsonObject, parseChapterMarkdown } from "./llm-adapter.js";
export { type LLMJudgeOptions, createLLMJudge, parseJudgeVerdict } from "./eval/llm-judge.js";
export { type JudgeMode, type EvalRunRecord, type EvalRunSummary, type PromotionDecisionRecord, type RsiState, ArcEvalStore } from "./eval/store.js";
export { type ClaudeCliOptions, type CliRunner, type CliRunResult, type ArcModelBackend, createClaudeCliCompleter, flattenMessages, loadArcModelBackend, childEnv, probeClaudeCli, type ArcModelStatus } from "./cli-adapter.js";

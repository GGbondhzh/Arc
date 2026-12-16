import { ApiResponseError, fetchJson } from "../hooks/use-api";
import { tr } from "./app-language";

// ── Core-aligned Arc API Types (per docs/arc/STUDIO_API_CONTRACT.md) ──

export type CoreChapterStage =
  | "outline"
  | "draft"
  | "audit"
  | "revise"
  | "await_author"
  | "persist"
  | "state_update"
  | "done";

export type CoreChapterJobStatus = "running" | "awaiting_author" | "done" | "rejected" | "halted";

export type CoreProposalStatus =
  | "draft"
  | "audited"
  | "awaiting_author"
  | "confirmed"
  | "committed"
  | "rejected"
  | "reverted";

export type CoreAuditDimension = "persona" | "hook" | "timeline" | "style" | "truth";
export type CoreAuditSeverity = "blocker" | "major" | "minor";

export interface ArcCharacter {
  readonly id: string;
  readonly name: string;
  readonly traits: ReadonlyArray<string>;
  readonly knows: ReadonlyArray<string>;
  readonly inventory: ReadonlyArray<string>;
  readonly version: number;
}

export interface ArcSetting {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly keywords: ReadonlyArray<string>;
  readonly version: number;
}

export interface ArcSecret {
  readonly id: string;
  readonly description: string;
  readonly keywords: ReadonlyArray<string>;
  readonly version: number;
}

export interface ArcHook {
  readonly id: string;
  readonly description: string;
  readonly plantedChapter: number;
  readonly dueByChapter: number;
  readonly status: "open" | "resolved";
  readonly resolvedChapter?: number;
  readonly version: number;
}

export interface ArcTimelineEvent {
  readonly id: string;
  readonly chapter: number;
  readonly day: number;
  readonly description: string;
  readonly flashback: boolean;
  readonly version: number;
}

export interface ArcStoryTruth {
  readonly schemaVersion: 1;
  readonly bookId: string;
  readonly revision: number;
  readonly lastCommittedChapter: number;
  readonly characters: Readonly<Record<string, ArcCharacter>>;
  readonly settings: Readonly<Record<string, ArcSetting>>;
  readonly secrets: Readonly<Record<string, ArcSecret>>;
  readonly hooks: Readonly<Record<string, ArcHook>>;
  readonly timeline: ReadonlyArray<ArcTimelineEvent>;
}

export interface ArcTruthResponse {
  readonly truth: ArcStoryTruth;
  readonly truthHash: string;
  readonly counts: {
    readonly characters: number;
    readonly settings: number;
    readonly secrets: number;
    readonly openHooks: number;
    readonly resolvedHooks: number;
    readonly timeline: number;
  };
}

export interface ArcTraceSummary {
  readonly durationMs: number;
  readonly tokens: { readonly input: number; readonly output: number; readonly total: number };
  readonly modelCalls: number;
  readonly auditCount: number;
  readonly revisionCount: number;
  readonly budgetExceeded: boolean;
}

export interface ArcPipelineChapter {
  readonly chapter: number;
  readonly stage: CoreChapterStage;
  readonly status: CoreChapterJobStatus;
  readonly revisions: number;
  readonly proposalId?: string;
  readonly proposalStatus?: CoreProposalStatus;
  readonly title?: string;
  readonly wordCount?: number;
  readonly lastError?: { readonly code: string; readonly message: string };
  readonly auditSummary?: {
    readonly verdict: "pass" | "needs_author";
    readonly totalIssues: number;
    readonly blockingIssues: number;
  };
  readonly traceSummary?: ArcTraceSummary;
  readonly history?: ReadonlyArray<{
    readonly stage: CoreChapterStage;
    readonly status: CoreChapterJobStatus;
    readonly at: string;
  }>;
}

export interface ArcPipelineResponse {
  readonly bookId: string;
  readonly truthRevision: number;
  readonly chapters: ReadonlyArray<ArcPipelineChapter>;
}

export interface ArcAuditEvidence {
  readonly line?: number;
  readonly quote?: string;
  readonly truthRef?: {
    readonly kind: "character" | "secret" | "hook" | "timeline" | "setting";
    readonly id: string;
    readonly version?: number;
  };
}

export interface ArcAuditIssue {
  readonly code: string;
  readonly dimension: CoreAuditDimension;
  readonly severity: CoreAuditSeverity;
  readonly message: string;
  readonly evidence: ReadonlyArray<ArcAuditEvidence>;
  readonly source: "assertion" | "reviewer";
}

export interface ArcAuditReportItem {
  readonly proposalId: string;
  readonly proposalStatus: CoreProposalStatus;
  readonly chapter: number;
  readonly verdict: "pass" | "needs_author";
  readonly checkedDimensions: ReadonlyArray<CoreAuditDimension>;
  readonly issues: ReadonlyArray<ArcAuditIssue>;
}

export interface ArcAuditsResponse {
  readonly bookId: string;
  readonly reports: ReadonlyArray<ArcAuditReportItem>;
}

export interface ArcTruthDiffPreview {
  readonly op: string;
  readonly targetKind: string;
  readonly targetId: string;
  readonly before: string;
  readonly after: string;
}

export interface ArcRevertEligibility {
  readonly canRevert: boolean;
  readonly reason?: "not_committed" | "not_latest" | "human_edited" | "snapshot_missing" | string;
}

export interface ArcProposalSummary {
  readonly id: string;
  readonly chapter: number;
  readonly title: string;
  readonly status: CoreProposalStatus;
  readonly baseRevision: number;
  readonly isStale?: boolean;
  readonly revisions: number;
  readonly wordCount?: number;
  readonly ops: ReadonlyArray<Record<string, unknown>>;
  readonly truthDiffPreview?: ReadonlyArray<ArcTruthDiffPreview>;
  readonly auditSummary?: {
    readonly verdict: "pass" | "needs_author";
    readonly blockingCodes: ReadonlyArray<string>;
    readonly totalIssues: number;
  };
  readonly authorOverrides?: ReadonlyArray<string>;
  readonly commit?: {
    readonly chapterHash: string;
    readonly truthRevision: number;
    readonly committedAt: string;
  } | null;
  readonly revertEligibility?: ArcRevertEligibility;
  readonly history: ReadonlyArray<{
    readonly from: CoreProposalStatus | null;
    readonly to: CoreProposalStatus;
    readonly actor: "model" | "author" | "system";
    readonly at: string;
    readonly note?: string;
  }>;
}

export interface ArcProposalsResponse {
  readonly bookId: string;
  readonly truthRevision: number;
  readonly proposals: ReadonlyArray<ArcProposalSummary>;
}

export interface ArcApproveRequest {
  readonly overrideIssueCodes?: ReadonlyArray<string>;
  readonly note?: string;
  readonly autoCommit?: boolean;
}

export interface ArcApproveResponse {
  readonly proposal: Partial<ArcProposalSummary> & { readonly id: string; readonly status: CoreProposalStatus };
  readonly truthRevision?: number;
}

export interface ArcRejectRequest {
  readonly note?: string;
}

export interface ArcRejectResponse {
  readonly proposal: Partial<ArcProposalSummary> & { readonly id: string; readonly status: CoreProposalStatus };
}

export interface ArcUndoResponse {
  readonly proposal: Partial<ArcProposalSummary> & { readonly id: string; readonly status: CoreProposalStatus };
  readonly truthRevision?: number;
}

export interface ArcResumeRequest {
  readonly resumeHalted: true;
  readonly budget?: { readonly maxTokens: number };
}

export interface ArcResumeResponse {
  readonly job: ArcPipelineChapter;
  readonly proposal?: ArcProposalSummary;
}

export interface ArcWriteNextRequest {
  readonly chapter?: number;
  readonly budget?: { readonly maxTokens: number };
}

export interface ArcWriteNextResponse {
  readonly status?: "running" | "awaiting_author" | "halted" | "done";
  readonly chapter?: number;
  readonly job?: ArcPipelineChapter;
  readonly proposal?: ArcProposalSummary;
}

export interface ArcModelStatus {
  readonly backend: "claude-cli" | "api" | string;
  readonly model: string | null;
  readonly effort: string | null;
  readonly ready: boolean;
  readonly cli?: {
    readonly found: boolean;
    readonly version?: string;
    readonly command?: string;
  };
  readonly note?: string;
}

export type ModelBannerState =
  | { readonly kind: "hidden" }
  | {
      readonly kind: "subscription_ready";
      readonly backend: string;
      readonly model: string | null;
      readonly effort: string | null;
      readonly version?: string;
    }
  | { readonly kind: "unconfigured"; readonly note?: string };

/**
 * Resolve the workbench top model banner state.
 *  - When a subscription CLI backend (e.g. `claude-cli`) reports `ready: true`,
 *    show a compact "subscription_ready" status instead of the missing-API banner.
 *  - When an API model service is connected or `backend: "api"` is ready, hide the banner.
 *  - Only show the "unconfigured" warning when neither API nor CLI backend is ready.
 */
export function resolveModelBannerState(params: {
  readonly hasServices: boolean;
  readonly arcModelStatus: ArcModelStatus | null;
}): ModelBannerState {
  const { hasServices, arcModelStatus } = params;
  if (arcModelStatus?.ready && arcModelStatus.backend !== "api") {
    return {
      kind: "subscription_ready",
      backend: arcModelStatus.backend,
      model: arcModelStatus.model,
      effort: arcModelStatus.effort,
      version: arcModelStatus.cli?.version,
    };
  }
  if (hasServices || (arcModelStatus?.ready && arcModelStatus.backend === "api")) {
    return { kind: "hidden" };
  }
  return {
    kind: "unconfigured",
    ...(arcModelStatus?.note ? { note: arcModelStatus.note } : {}),
  };
}

// ── Structured Error Handling ──

export class ArcApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ArcApiError";
  }
}

export function toArcApiError(error: unknown): ArcApiError {
  if (error instanceof ArcApiError) return error;
  if (error instanceof ApiResponseError) {
    const payload = error.payload as
      | { error?: { code?: unknown; message?: unknown; details?: unknown } | string }
      | undefined;
    const errObj = payload && typeof payload.error === "object" && payload.error !== null ? payload.error : null;
    const code =
      errObj && typeof errObj.code === "string" && errObj.code.trim()
        ? errObj.code
        : error.status === 404
          ? "ARC_ENDPOINT_NOT_FOUND"
          : `HTTP_${error.status}`;
    const message =
      errObj && typeof errObj.message === "string" && errObj.message.trim()
        ? errObj.message
        : error.message;
    const details =
      errObj && typeof errObj.details === "object" && errObj.details !== null
        ? (errObj.details as Record<string, unknown>)
        : undefined;
    return new ArcApiError(error.status, code, message, details);
  }
  return new ArcApiError(0, "ARC_NETWORK_ERROR", error instanceof Error ? error.message : String(error));
}

export interface AuthorFacingArcError {
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly blockingCodes?: ReadonlyArray<string>;
  readonly action?: "open_services";
}

export function formatArcErrorForAuthor(error: unknown): AuthorFacingArcError {
  const err = toArcApiError(error);
  switch (err.code) {
    case "ARC_HUMAN_EDITED": {
      const expected = typeof err.details?.expectedHash === "string" ? err.details.expectedHash.slice(0, 8) : null;
      const actual = typeof err.details?.actualHash === "string" ? err.details.actualHash.slice(0, 8) : null;
      const hashHint = expected ? ` (expected ${expected}…, disk ${actual ?? "missing"}…)` : "";
      return {
        code: err.code,
        title: tr("已阻止撤销：章节已被人工编辑", "Revert Blocked: Chapter Was Edited Manually"),
        detail: tr(
          `该章节在落盘后已被作者手动修改，为保护人工编辑内容，系统已拒绝自动回滚${hashHint}。请手动对比或编辑章节文件。`,
          `This chapter was modified on disk after commit. Automatic revert is blocked to protect your manual edits${hashHint}.`,
        ),
      };
    }
    case "ARC_UNRESOLVED_CONFLICTS": {
      const missing = Array.isArray(err.details?.missing)
        ? err.details.missing.filter((v): v is string => typeof v === "string")
        : [];
      return {
        code: err.code,
        title: tr("存在未豁免的阻断审计冲突", "Unresolved Blocking Audit Conflicts"),
        detail: tr(
          `以下阻塞问题尚未经作者显式豁免：${missing.join(", ") || err.message}。请勾选豁免后再次确认，或先拒绝并修订。`,
          `Blocking issues require explicit author override: ${missing.join(", ") || err.message}.`,
        ),
        blockingCodes: missing,
      };
    }
    case "ARC_PROPOSAL_STALE":
      return {
        code: err.code,
        title: tr("真相版本冲突：提案已过期", "Truth Revision Conflict: Proposal Is Stale"),
        detail: tr(
          `该提案基于旧版真相文件生成，落盘前已被后续提交推进。请重新审计或修订后再确认。（${err.message}）`,
          `This proposal was built on an older truth revision. Re-audit or revise before confirming. (${err.message})`,
        ),
      };
    case "ARC_REVERT_NOT_LATEST":
      return {
        code: err.code,
        title: tr("仅支持撤销最新一次落盘", "Only the Latest Commit Can Be Reverted"),
        detail: tr(
          "后续已有更新的章节提交，请按倒序先撤销最新的落盘提案。",
          "Newer commits exist on top of this proposal. Revert later commits first.",
        ),
      };
    case "ARC_JOB_HALTED":
    case "ARC_BUDGET_EXCEEDED": {
      const used = typeof err.details?.used === "number" ? err.details.used.toLocaleString() : null;
      const limit = typeof err.details?.limit === "number" ? err.details.limit.toLocaleString() : null;
      const budgetText = used && limit ? ` (${used} / ${limit} tokens)` : "";
      return {
        code: err.code,
        title: tr("章节管线触发预算熔断", "Chapter Pipeline Halted by Budget Cap"),
        detail: tr(
          `本章消耗已超出预算上限${budgetText}，管线已安全暂停。请提高预算后显式点击续跑。`,
          `Token usage exceeded the chapter budget${budgetText}. Increase the budget and resume explicitly.`,
        ),
      };
    }
    case "ARC_ILLEGAL_TRANSITION":
      return {
        code: err.code,
        title: tr("提案状态已变更，无法执行该操作", "Proposal State Changed"),
        detail: tr(
          `当前提案状态不允许该流转，请刷新后重试。（${err.message}）`,
          `This transition is not allowed for the current proposal status. (${err.message})`,
        ),
      };
    case "ARC_MODEL_UNAVAILABLE":
      return {
        code: err.code,
        title: tr("未配置可用模型，无法运行 Arc 写章/续跑", "No Model Configured for Arc Pipeline"),
        detail: tr(
          "请先在左侧「模型配置」中配置服务商与 API Key，再启动 Arc 写下一章或续跑。",
          "Configure an AI provider and API key in Model Config before running Arc write or resume.",
        ),
        action: "open_services",
      };
    case "ARC_JOB_RUNNING":
      return {
        code: err.code,
        title: tr("当前书目已有正在运行的写章任务", "A Chapter Job Is Already Running"),
        detail: tr(
          "同一本书同一时间仅允许一个 Arc 写章任务，请等待当前管线完成或进入待确认状态。",
          "Only one Arc chapter job can run per book at a time. Wait for the current run to finish.",
        ),
      };
    case "ARC_MODEL_RATE_LIMITED":
      return {
        code: err.code,
        title: tr("模型服务触发限流", "Model Provider Rate Limited"),
        detail: tr(
          "上游模型服务暂时限流，当前章节阶段已安全持久化，请稍后重试。",
          "Upstream model provider is rate-limited. The chapter stage is safely persisted; retry later.",
        ),
      };
    default:
      return {
        code: err.code,
        title: tr("Arc 操作未完成", "Arc Action Failed"),
        detail: err.message,
      };
  }
}

// ── Fetch Client Functions ──

export interface ArcFetchDeps {
  readonly fetchImpl?: typeof fetch;
}

function bookArcBase(bookId: string): string {
  return `/books/${encodeURIComponent(bookId)}/arc`;
}

async function arcRequest<T>(path: string, init: RequestInit = {}, deps?: ArcFetchDeps): Promise<T> {
  try {
    return await fetchJson<T>(path, init, deps);
  } catch (error) {
    throw toArcApiError(error);
  }
}

export function fetchArcTruth(bookId: string, deps?: ArcFetchDeps): Promise<ArcTruthResponse> {
  return arcRequest<ArcTruthResponse>(`${bookArcBase(bookId)}/truth`, {}, deps);
}

export function fetchArcPipeline(bookId: string, deps?: ArcFetchDeps): Promise<ArcPipelineResponse> {
  return arcRequest<ArcPipelineResponse>(`${bookArcBase(bookId)}/pipeline`, {}, deps);
}

export function fetchArcAudits(
  bookId: string,
  query?: { readonly chapter?: number; readonly onlyBlocking?: boolean },
  deps?: ArcFetchDeps,
): Promise<ArcAuditsResponse> {
  const params = new URLSearchParams();
  if (query?.chapter !== undefined) params.set("chapter", String(query.chapter));
  if (query?.onlyBlocking) params.set("onlyBlocking", "true");
  const qs = params.toString();
  return arcRequest<ArcAuditsResponse>(`${bookArcBase(bookId)}/audits${qs ? `?${qs}` : ""}`, {}, deps);
}

export function fetchArcProposals(
  bookId: string,
  query?: { readonly status?: string; readonly chapter?: number },
  deps?: ArcFetchDeps,
): Promise<ArcProposalsResponse> {
  const params = new URLSearchParams();
  if (query?.status) params.set("status", query.status);
  if (query?.chapter !== undefined) params.set("chapter", String(query.chapter));
  const qs = params.toString();
  return arcRequest<ArcProposalsResponse>(`${bookArcBase(bookId)}/proposals${qs ? `?${qs}` : ""}`, {}, deps);
}

export function approveArcProposal(
  bookId: string,
  proposalId: string,
  body: ArcApproveRequest = {},
  deps?: ArcFetchDeps,
): Promise<ArcApproveResponse> {
  return arcRequest<ArcApproveResponse>(
    `${bookArcBase(bookId)}/proposals/${encodeURIComponent(proposalId)}/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoCommit: true, ...body }),
    },
    deps,
  );
}

export function rejectArcProposal(
  bookId: string,
  proposalId: string,
  body: ArcRejectRequest = {},
  deps?: ArcFetchDeps,
): Promise<ArcRejectResponse> {
  return arcRequest<ArcRejectResponse>(
    `${bookArcBase(bookId)}/proposals/${encodeURIComponent(proposalId)}/reject`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    deps,
  );
}

export function undoArcProposal(
  bookId: string,
  proposalId: string,
  deps?: ArcFetchDeps,
): Promise<ArcUndoResponse> {
  return arcRequest<ArcUndoResponse>(
    `${bookArcBase(bookId)}/proposals/${encodeURIComponent(proposalId)}/undo`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
    deps,
  );
}

export function resumeArcChapter(
  bookId: string,
  chapter: number,
  body: ArcResumeRequest,
  deps?: ArcFetchDeps,
): Promise<ArcResumeResponse> {
  return arcRequest<ArcResumeResponse>(
    `${bookArcBase(bookId)}/chapters/${chapter}/resume`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    deps,
  );
}

export function writeNextArcChapter(
  bookId: string,
  body: ArcWriteNextRequest = {},
  deps?: ArcFetchDeps,
): Promise<ArcWriteNextResponse> {
  return arcRequest<ArcWriteNextResponse>(
    `${bookArcBase(bookId)}/chapters/write-next`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    deps,
  );
}

/** Probe `/api/v1/arc/model/status`; returns null gracefully when endpoint is absent (404). */
export async function fetchArcModelStatus(deps?: ArcFetchDeps): Promise<ArcModelStatus | null> {
  try {
    return await arcRequest<ArcModelStatus>("/arc/model/status", {}, deps);
  } catch {
    return null;
  }
}

export interface ArcWorkbenchBundle {
  readonly mode: "live" | "uninitialized" | "backend_unavailable" | "error";
  readonly truth: ArcTruthResponse | null;
  readonly pipeline: ArcPipelineResponse | null;
  readonly audits: ArcAuditsResponse | null;
  readonly proposals: ArcProposalsResponse | null;
  readonly error: AuthorFacingArcError | null;
}

export async function fetchArcWorkbenchBundle(
  bookId: string,
  deps?: ArcFetchDeps,
): Promise<ArcWorkbenchBundle> {
  const [truthRes, pipelineRes, auditsRes, proposalsRes] = await Promise.allSettled([
    fetchArcTruth(bookId, deps),
    fetchArcPipeline(bookId, deps),
    fetchArcAudits(bookId, undefined, deps),
    fetchArcProposals(bookId, undefined, deps),
  ]);

  const truth = truthRes.status === "fulfilled" ? truthRes.value : null;
  const pipeline = pipelineRes.status === "fulfilled" ? pipelineRes.value : null;
  const audits = auditsRes.status === "fulfilled" ? auditsRes.value : null;
  const proposals = proposalsRes.status === "fulfilled" ? proposalsRes.value : null;

  if (truth || pipeline || audits || proposals) {
    return { mode: "live", truth, pipeline, audits, proposals, error: null };
  }

  const errors = [truthRes, pipelineRes, auditsRes, proposalsRes]
    .filter((r): r is PromiseRejectedResult => r.status === "rejected")
    .map((r) => toArcApiError(r.reason));

  if (errors.some((e) => e.code === "ARC_TRUTH_MISSING")) {
    return { mode: "uninitialized", truth: null, pipeline: null, audits: null, proposals: null, error: null };
  }

  if (errors.every((e) => e.status === 404)) {
    return { mode: "backend_unavailable", truth: null, pipeline: null, audits: null, proposals: null, error: null };
  }

  return {
    mode: "error",
    truth: null,
    pipeline: null,
    audits: null,
    proposals: null,
    error: errors[0] ? formatArcErrorForAuthor(errors[0]) : null,
  };
}

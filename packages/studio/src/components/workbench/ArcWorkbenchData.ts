import { FOUNDATION_FILE_LABELS, roleFromPath } from "../../lib/truth-display";
import type {
  ArcAuditReportItem,
  ArcPipelineChapter,
  ArcProposalSummary,
  ArcRevertEligibility,
  ArcStoryTruth,
  ArcTruthDiffPreview,
  CoreAuditDimension,
  CoreAuditSeverity,
  CoreChapterJobStatus,
  CoreChapterStage,
  CoreProposalStatus,
} from "../../lib/arc-api";

export type PipelineStage = "outline" | "draft" | "audit" | "revise" | "confirm" | "commit";

export interface PipelineStageMeta {
  readonly id: PipelineStage;
  readonly labelZh: string;
  readonly labelEn: string;
  readonly ownerZh: string;
  readonly ownerEn: string;
}

export const PIPELINE_STAGES: ReadonlyArray<PipelineStageMeta> = [
  { id: "outline", labelZh: "大纲", labelEn: "Outline", ownerZh: "作者 / Agent", ownerEn: "Author / Agent" },
  { id: "draft", labelZh: "草稿", labelEn: "Draft", ownerZh: "Agent", ownerEn: "Agent" },
  { id: "audit", labelZh: "审计", labelEn: "Audit", ownerZh: "Agent", ownerEn: "Agent" },
  { id: "revise", labelZh: "修订", labelEn: "Revise", ownerZh: "Agent", ownerEn: "Agent" },
  { id: "confirm", labelZh: "确认", labelEn: "Confirm", ownerZh: "作者决策", ownerEn: "Author" },
  { id: "commit", labelZh: "落盘", labelEn: "Commit", ownerZh: "真相落盘", ownerEn: "Committed" },
];

export type TruthCategory = "character" | "setting" | "secret" | "hook" | "timeline";

export interface WorkbenchTruthItem {
  readonly id: string;
  readonly category: TruthCategory;
  readonly title: string;
  readonly filePath: string;
  readonly summary: string;
  readonly metaLabel: string;
  readonly version?: number;
}

export interface WorkbenchChapterItem {
  readonly number: number;
  readonly title: string;
  readonly wordCount: number;
  readonly stage: PipelineStage;
  readonly jobStatus?: CoreChapterJobStatus;
  readonly proposalId?: string;
  readonly proposalStatus?: CoreProposalStatus;
  readonly observationCount: number;
  readonly blockingCount: number;
  readonly totalTokens?: number;
  readonly budgetExceeded?: boolean;
  readonly lastError?: { readonly code: string; readonly message: string };
  readonly stageInferred: boolean;
}

export type AuditSeverity = "high" | "medium" | "low";

export interface WorkbenchAuditItem {
  readonly id: string;
  readonly code: string;
  readonly chapterNumber: number;
  readonly proposalId?: string;
  readonly dimension: CoreAuditDimension;
  readonly categoryZh: string;
  readonly categoryEn: string;
  readonly severity: AuditSeverity;
  readonly coreSeverity: CoreAuditSeverity;
  readonly title: string;
  readonly detail: string;
  readonly quote?: string;
  readonly line?: number;
  readonly sourceTruthFile: string;
}

export interface WorkbenchProposalItem {
  readonly id: string;
  readonly chapter: number;
  readonly title: string;
  readonly status: CoreProposalStatus;
  readonly baseRevision: number;
  readonly isStale: boolean;
  readonly revisions: number;
  readonly wordCount?: number;
  readonly targetFile: string;
  readonly chapterRef: string;
  readonly blockingCodes: ReadonlyArray<string>;
  readonly totalIssues: number;
  readonly authorOverrides: ReadonlyArray<string>;
  readonly diffItems: ReadonlyArray<ArcTruthDiffPreview>;
  readonly revertEligibility: ArcRevertEligibility;
  readonly committedAt?: string;
}

// ── Legacy / Fallback Raw Types (when Arc API is not mounted yet) ──

export interface RawTruthFile {
  readonly name: string;
  readonly size: number;
  readonly preview: string;
  readonly readonly?: boolean;
  readonly readonlyReason?: string;
}

export interface RawChapterMeta {
  readonly number: number;
  readonly title: string;
  readonly wordCount: number;
  readonly observations?: ReadonlyArray<unknown>;
}

// ── Core Arc API → UI View Mappers ──

export function mapCoreStageToPipelineStage(stage: CoreChapterStage): PipelineStage {
  switch (stage) {
    case "outline":
      return "outline";
    case "draft":
      return "draft";
    case "audit":
      return "audit";
    case "revise":
      return "revise";
    case "await_author":
      return "confirm";
    case "persist":
    case "state_update":
    case "done":
      return "commit";
  }
}

export function mapCoreSeverity(severity: CoreAuditSeverity): AuditSeverity {
  switch (severity) {
    case "blocker":
      return "high";
    case "major":
      return "medium";
    case "minor":
      return "low";
  }
}

function dimensionLabels(dimension: CoreAuditDimension): { zh: string; en: string } {
  switch (dimension) {
    case "persona":
      return { zh: "人设 / 认知", en: "Persona" };
    case "hook":
      return { zh: "伏笔追踪", en: "Hook" };
    case "timeline":
      return { zh: "时间线", en: "Timeline" };
    case "style":
      return { zh: "文风规则", en: "Style" };
    case "truth":
      return { zh: "真相 / 引用", en: "Truth" };
  }
}

export function mapArcTruthToItems(truth: ArcStoryTruth): ReadonlyArray<WorkbenchTruthItem> {
  const items: WorkbenchTruthItem[] = [];

  for (const c of Object.values(truth.characters)) {
    const parts: string[] = [];
    if (c.traits.length) parts.push(`特质：${c.traits.join("、")}`);
    if (c.inventory.length) parts.push(`持有：${c.inventory.join("、")}`);
    if (c.knows.length) parts.push(`已知秘密：${c.knows.length} 项`);
    items.push({
      id: `char:${c.id}`,
      category: "character",
      title: c.name,
      filePath: `arc/truth/story_truth.json#characters.${c.id}`,
      summary: parts.join(" · ") || "（暂无特质与持有物记录）",
      metaLabel: `v${c.version}`,
      version: c.version,
    });
  }

  for (const s of Object.values(truth.settings)) {
    items.push({
      id: `setting:${s.id}`,
      category: "setting",
      title: s.title,
      filePath: `arc/truth/story_truth.json#settings.${s.id}`,
      summary: compactPreview(s.body),
      metaLabel: `v${s.version}`,
      version: s.version,
    });
  }

  for (const sec of Object.values(truth.secrets)) {
    items.push({
      id: `secret:${sec.id}`,
      category: "secret",
      title: sec.description,
      filePath: `arc/truth/story_truth.json#secrets.${sec.id}`,
      summary: `触发词：${sec.keywords.join("、")}`,
      metaLabel: `v${sec.version}`,
      version: sec.version,
    });
  }

  for (const h of Object.values(truth.hooks)) {
    items.push({
      id: `hook:${h.id}`,
      category: "hook",
      title: h.description,
      filePath: `arc/truth/story_truth.json#hooks.${h.id}`,
      summary:
        h.status === "resolved"
          ? `第 ${h.plantedChapter} 章埋设 · 第 ${h.resolvedChapter ?? h.dueByChapter} 章已回收`
          : `第 ${h.plantedChapter} 章埋设 · 预期第 ${h.dueByChapter} 章回收`,
      metaLabel: h.status === "resolved" ? `已回收 · v${h.version}` : `待回收 · v${h.version}`,
      version: h.version,
    });
  }

  for (const ev of truth.timeline) {
    items.push({
      id: `timeline:${ev.id}`,
      category: "timeline",
      title: `Day ${ev.day}${ev.flashback ? "（闪回）" : ""} · 第 ${ev.chapter} 章`,
      filePath: `arc/truth/story_truth.json#timeline.${ev.id}`,
      summary: ev.description,
      metaLabel: `v${ev.version}`,
      version: ev.version,
    });
  }

  return items;
}

export function mapArcPipelineToItems(
  chapters: ReadonlyArray<ArcPipelineChapter>,
): ReadonlyArray<WorkbenchChapterItem> {
  return [...chapters]
    .sort((a, b) => a.chapter - b.chapter)
    .map((ch) => ({
      number: ch.chapter,
      title: ch.title || `第 ${ch.chapter} 章`,
      wordCount: ch.wordCount ?? 0,
      stage: mapCoreStageToPipelineStage(ch.stage),
      jobStatus: ch.status,
      proposalId: ch.proposalId,
      proposalStatus: ch.proposalStatus,
      observationCount: ch.auditSummary?.totalIssues ?? 0,
      blockingCount: ch.auditSummary?.blockingIssues ?? 0,
      totalTokens: ch.traceSummary?.tokens.total,
      budgetExceeded: ch.traceSummary?.budgetExceeded ?? ch.status === "halted",
      lastError: ch.lastError,
      stageInferred: false,
    }));
}

export function mapArcAuditsToItems(
  reports: ReadonlyArray<ArcAuditReportItem>,
): ReadonlyArray<WorkbenchAuditItem> {
  const items: WorkbenchAuditItem[] = [];
  for (const rep of reports) {
    rep.issues.forEach((issue, idx) => {
      const dims = dimensionLabels(issue.dimension);
      const quoteEv = issue.evidence.find((e) => e.quote || e.line !== undefined);
      const truthEv = issue.evidence.find((e) => e.truthRef);
      const refText = truthEv?.truthRef
        ? `${truthEv.truthRef.kind}:${truthEv.truthRef.id}${truthEv.truthRef.version ? ` (v${truthEv.truthRef.version})` : ""}`
        : `proposal:${rep.proposalId}`;
      items.push({
        id: `${rep.proposalId}:${issue.code}:${idx}`,
        code: issue.code,
        chapterNumber: rep.chapter,
        proposalId: rep.proposalId,
        dimension: issue.dimension,
        categoryZh: dims.zh,
        categoryEn: dims.en,
        severity: mapCoreSeverity(issue.severity),
        coreSeverity: issue.severity,
        title: issue.code,
        detail: issue.message,
        quote: quoteEv?.quote,
        line: quoteEv?.line,
        sourceTruthFile: refText,
      });
    });
  }
  return items;
}

export function mapArcProposalsToItems(
  proposals: ReadonlyArray<ArcProposalSummary>,
): ReadonlyArray<WorkbenchProposalItem> {
  return proposals.map((p) => {
    const diffItems: ReadonlyArray<ArcTruthDiffPreview> =
      p.truthDiffPreview && p.truthDiffPreview.length > 0
        ? p.truthDiffPreview
        : p.ops.map((op, idx) => ({
            op: String(op.op ?? `op#${idx + 1}`),
            targetKind: "truth",
            targetId: String(op.characterId ?? op.hookId ?? op.secretId ?? ""),
            before: `revision ${p.baseRevision}`,
            after: JSON.stringify(op),
          }));

    return {
      id: p.id,
      chapter: p.chapter,
      title: p.title || `第 ${p.chapter} 章提案`,
      status: p.status,
      baseRevision: p.baseRevision,
      isStale: p.isStale === true,
      revisions: p.revisions,
      wordCount: p.wordCount,
      targetFile: `arc/chapters/${String(p.chapter).padStart(4, "0")}.md`,
      chapterRef: `CH.${String(p.chapter).padStart(2, "0")} · ${p.id}`,
      blockingCodes: p.auditSummary?.blockingCodes ?? [],
      totalIssues: p.auditSummary?.totalIssues ?? 0,
      authorOverrides: p.authorOverrides ?? [],
      diffItems,
      revertEligibility: p.revertEligibility ?? {
        canRevert: p.status === "committed",
        ...(p.status !== "committed" ? { reason: "not_committed" } : {}),
      },
      committedAt: p.commit?.committedAt,
    };
  });
}

// ── Legacy Markdown Truth / Chapter Fallbacks (real files from InkOS API) ──

export function classifyTruthFile(file: RawTruthFile): WorkbenchTruthItem | null {
  if (file.readonlyReason === "runtime-diagnostic") return null;

  const role = roleFromPath(file.name);
  if (role) {
    return {
      id: file.name,
      category: "character",
      title: role.name,
      filePath: file.name,
      summary: compactPreview(file.preview),
      metaLabel: `${file.size.toLocaleString()} 字`,
    };
  }

  if (file.name === "pending_hooks.md") {
    return {
      id: file.name,
      category: "hook",
      title: FOUNDATION_FILE_LABELS[file.name] ?? "伏笔池",
      filePath: file.name,
      summary: compactPreview(file.preview),
      metaLabel: `${file.size.toLocaleString()} 字`,
    };
  }

  if (file.name === "current_state.md") {
    return {
      id: file.name,
      category: "timeline",
      title: FOUNDATION_FILE_LABELS[file.name] ?? "当前状态与时间线",
      filePath: file.name,
      summary: compactPreview(file.preview),
      metaLabel: `${file.size.toLocaleString()} 字`,
    };
  }

  return {
    id: file.name,
    category: "setting",
    title: FOUNDATION_FILE_LABELS[file.name] ?? file.name,
    filePath: file.name,
    summary: compactPreview(file.preview),
    metaLabel: `${file.size.toLocaleString()} 字`,
  };
}

function compactPreview(preview: string): string {
  const cleaned = preview
    .replace(/^#+\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 96 ? `${cleaned.slice(0, 96)}…` : cleaned || "（暂无摘要内容）";
}

export function mapChaptersToPipeline(
  chapters: ReadonlyArray<RawChapterMeta>,
  isWritingBook: boolean,
): ReadonlyArray<WorkbenchChapterItem> {
  if (chapters.length === 0) return [];
  return chapters.map((ch, idx) => {
    const obsCount = Array.isArray(ch.observations) ? ch.observations.length : 0;
    const isLatest = idx === chapters.length - 1;
    let stage: PipelineStage = "commit";
    if (isWritingBook && isLatest) {
      stage = "draft";
    } else if (obsCount > 0) {
      stage = "audit";
    } else if ((ch.wordCount ?? 0) === 0) {
      stage = "outline";
    }
    return {
      number: ch.number,
      title: ch.title || `第 ${ch.number} 章`,
      wordCount: ch.wordCount ?? 0,
      stage,
      observationCount: obsCount,
      blockingCount: 0,
      stageInferred: true,
    };
  });
}

export function extractRealAuditItems(
  chapters: ReadonlyArray<RawChapterMeta>,
): ReadonlyArray<WorkbenchAuditItem> {
  const items: WorkbenchAuditItem[] = [];
  for (const ch of chapters) {
    const observations = Array.isArray(ch.observations) ? ch.observations : [];
    observations.forEach((raw, idx) => {
      const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
      const text =
        typeof raw === "string"
          ? raw
          : String(obj?.message ?? obj?.description ?? obj?.summary ?? JSON.stringify(raw));
      const severityRaw = String(obj?.severity ?? "medium").toLowerCase();
      const severity: AuditSeverity =
        severityRaw === "high" || severityRaw === "critical" || severityRaw === "error" || severityRaw === "blocker"
          ? "high"
          : severityRaw === "low" || severityRaw === "info" || severityRaw === "minor"
            ? "low"
            : "medium";
      const coreSeverity: CoreAuditSeverity =
        severity === "high" ? "blocker" : severity === "low" ? "minor" : "major";
      items.push({
        id: `real-obs-${ch.number}-${idx}`,
        code: String(obj?.code ?? "observation"),
        chapterNumber: ch.number,
        dimension: "truth",
        categoryZh: String(obj?.category ?? "连续性观察"),
        categoryEn: String(obj?.category ?? "Continuity"),
        severity,
        coreSeverity,
        title: String(obj?.title ?? `第 ${ch.number} 章审计观察 #${idx + 1}`),
        detail: text,
        sourceTruthFile: String(obj?.source ?? "story/current_state.md"),
      });
    });
  }
  return items;
}

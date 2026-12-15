import { FOUNDATION_FILE_LABELS, roleFromPath } from "../../lib/truth-display";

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

export type TruthCategory = "character" | "setting" | "hook" | "timeline";

export interface WorkbenchTruthItem {
  readonly id: string;
  readonly category: TruthCategory;
  readonly title: string;
  readonly filePath: string;
  readonly summary: string;
  readonly sizeLabel: string;
  readonly isSample: boolean;
}

export interface WorkbenchChapterItem {
  readonly number: number;
  readonly title: string;
  readonly wordCount: number;
  readonly stage: PipelineStage;
  readonly observationCount: number;
  readonly isSample: boolean;
  readonly stageInferred: boolean;
}

export type AuditSeverity = "high" | "medium" | "low";

export interface WorkbenchAuditItem {
  readonly id: string;
  readonly chapterNumber: number;
  readonly categoryZh: string;
  readonly categoryEn: string;
  readonly severity: AuditSeverity;
  readonly title: string;
  readonly detail: string;
  readonly sourceTruthFile: string;
  readonly isSample: boolean;
}

export type ProposalDecision = "pending" | "approved" | "rejected";

export interface WorkbenchProposalItem {
  readonly id: string;
  readonly targetTypeZh: string;
  readonly targetTypeEn: string;
  readonly targetFile: string;
  readonly chapterRef: string;
  readonly title: string;
  readonly reason: string;
  readonly beforeSnippet: string;
  readonly afterSnippet: string;
  readonly isSample: boolean;
}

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
      sizeLabel: `${file.size.toLocaleString()} 字`,
      isSample: false,
    };
  }

  if (file.name === "pending_hooks.md") {
    return {
      id: file.name,
      category: "hook",
      title: FOUNDATION_FILE_LABELS[file.name] ?? "伏笔池",
      filePath: file.name,
      summary: compactPreview(file.preview),
      sizeLabel: `${file.size.toLocaleString()} 字`,
      isSample: false,
    };
  }

  if (file.name === "current_state.md") {
    return {
      id: file.name,
      category: "timeline",
      title: FOUNDATION_FILE_LABELS[file.name] ?? "当前状态与时间线",
      filePath: file.name,
      summary: compactPreview(file.preview),
      sizeLabel: `${file.size.toLocaleString()} 字`,
      isSample: false,
    };
  }

  return {
    id: file.name,
    category: "setting",
    title: FOUNDATION_FILE_LABELS[file.name] ?? file.name,
    filePath: file.name,
    summary: compactPreview(file.preview),
    sizeLabel: `${file.size.toLocaleString()} 字`,
    isSample: false,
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
      isSample: false,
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
        severityRaw === "high" || severityRaw === "critical" || severityRaw === "error"
          ? "high"
          : severityRaw === "low" || severityRaw === "info"
            ? "low"
            : "medium";
      items.push({
        id: `real-obs-${ch.number}-${idx}`,
        chapterNumber: ch.number,
        categoryZh: String(obj?.category ?? "连续性观察"),
        categoryEn: String(obj?.category ?? "Continuity"),
        severity,
        title: String(obj?.title ?? `第 ${ch.number} 章审计观察 #${idx + 1}`),
        detail: text,
        sourceTruthFile: String(obj?.source ?? "story/current_state.md"),
        isSample: false,
      });
    });
  }
  return items;
}

// ── Sample / Placeholder Data (Explicitly badged in UI when backend has no data yet) ──

export const SAMPLE_TRUTH_ITEMS: ReadonlyArray<WorkbenchTruthItem> = [
  {
    id: "sample-role-lin",
    category: "character",
    title: "林砚（主角 · 档案官）",
    filePath: "roles/主要角色/林砚.md",
    summary: "旧港档案局夜班书记，左腕有潮汐灼痕；核心动机是追查三年前沉船卷宗被篡改的真相。",
    sizeLabel: "示例 · 1,420 字",
    isSample: true,
  },
  {
    id: "sample-role-shen",
    category: "character",
    title: "沈清弦（调查记者）",
    filePath: "roles/主要角色/沈清弦.md",
    summary: "持有半份灯塔值班日志，与林砚存在信息不对称的合作关系，第 8 章前尚未得知潮汐协议的存在。",
    sizeLabel: "示例 · 980 字",
    isSample: true,
  },
  {
    id: "sample-setting-rules",
    category: "setting",
    title: "世界观与叙事规则",
    filePath: "book_rules.md",
    summary: "潮汐钟每逢朔望失准 17 分钟；任何未在档案登记的物品不得在港务局密室中凭空出现。",
    sizeLabel: "示例 · 2,150 字",
    isSample: true,
  },
  {
    id: "sample-hook-01",
    category: "hook",
    title: "伏笔 #H-04：失踪的铜钥匙",
    filePath: "pending_hooks.md",
    summary: "第 3 章林砚在旧雨衣口袋摸到刻有「09」编号的铜钥匙，预期在第 12 章暗闸开启时回收。",
    sizeLabel: "示例 · 待回收",
    isSample: true,
  },
  {
    id: "sample-timeline-state",
    category: "timeline",
    title: "第 11 章末时间线与当前状态",
    filePath: "current_state.md",
    summary: "1994 年 11 月 14 日 22:40 · 暴雨将至 · 林砚位于旧港三号码头，沈清弦正前往电报房。",
    sizeLabel: "示例 · 已同步",
    isSample: true,
  },
];

export const SAMPLE_CHAPTER_PIPELINE: ReadonlyArray<WorkbenchChapterItem> = [
  { number: 9, title: "雾港值班表", wordCount: 3420, stage: "commit", observationCount: 0, isSample: true, stageInferred: false },
  { number: 10, title: "失准的十七分钟", wordCount: 3680, stage: "confirm", observationCount: 0, isSample: true, stageInferred: false },
  { number: 11, title: "三号码头的回声", wordCount: 3510, stage: "revise", observationCount: 2, isSample: true, stageInferred: false },
  { number: 12, title: "九号暗闸（待审）", wordCount: 2890, stage: "audit", observationCount: 1, isSample: true, stageInferred: false },
];

export const SAMPLE_AUDIT_ITEMS: ReadonlyArray<WorkbenchAuditItem> = [
  {
    id: "sample-audit-1",
    chapterNumber: 11,
    categoryZh: "时间线冲突",
    categoryEn: "Timeline Conflict",
    severity: "high",
    title: "电报房闭馆时间与第 7 章设定冲突",
    detail: "草稿中沈清弦于 22:40 推门进入电报房，但 book_rules.md 记载港务电报房 22:00 落锁，需补充备用通道或调整时间点。",
    sourceTruthFile: "book_rules.md",
    isSample: true,
  },
  {
    id: "sample-audit-2",
    chapterNumber: 11,
    categoryZh: "角色认知越界",
    categoryEn: "Knowledge Leak",
    severity: "medium",
    title: "沈清弦提前提及「潮汐协议」名称",
    detail: "根据角色真相文件，沈清弦在第 12 章看到密室档案前尚不知晓协议全称，建议改为仅描述其现象。",
    sourceTruthFile: "roles/主要角色/沈清弦.md",
    isSample: true,
  },
  {
    id: "sample-audit-3",
    chapterNumber: 12,
    categoryZh: "伏笔提醒",
    categoryEn: "Hook Payoff",
    severity: "low",
    title: "伏笔 #H-04 已到达预期回收窗口",
    detail: "pending_hooks.md 标记「09 号铜钥匙」计划在第 12 章暗闸处回收，当前草稿尚未呼应。",
    sourceTruthFile: "pending_hooks.md",
    isSample: true,
  },
];

export const SAMPLE_PROPOSALS: ReadonlyArray<WorkbenchProposalItem> = [
  {
    id: "sample-prop-1",
    targetTypeZh: "真相文件更新",
    targetTypeEn: "Truth Update",
    targetFile: "current_state.md",
    chapterRef: "第 10 章落盘",
    title: "更新林砚持有物与伤势状态",
    reason: "第 10 章确认定稿后，林砚已将「潮汐钟齿轮」交由陈伯保管，需同步至当前状态真相文件。",
    beforeSnippet: "持有物：09号铜钥匙、旧潮汐钟齿轮、值班日志复印件",
    afterSnippet: "持有物：09号铜钥匙、值班日志复印件（潮汐钟齿轮已寄存于钟表铺陈伯处）",
    isSample: true,
  },
  {
    id: "sample-prop-2",
    targetTypeZh: "章节修订提案",
    targetTypeEn: "Chapter Revision",
    targetFile: "chapters/011.md",
    chapterRef: "第 11 章修订",
    title: "修正电报房进入方式以消除时间线冲突",
    reason: "依据审计 #1：保留 22:40 暴雨节点，改为由值夜学徒阿周开侧门放行，维持港务局 22:00 落锁规则不变。",
    beforeSnippet: "沈清弦收起雨伞，推开电报房虚掩的橡木大门。",
    afterSnippet: "沈清弦绕到后巷敲响三下铜环，值夜学徒阿周探出头，侧身替她留出一道门缝。",
    isSample: true,
  },
  {
    id: "sample-prop-3",
    targetTypeZh: "伏笔状态变更",
    targetTypeEn: "Hook Transition",
    targetFile: "pending_hooks.md",
    chapterRef: "第 12 章预埋",
    title: "将伏笔 #H-04 状态标记为「待回收确认」",
    reason: "已在第 12 章大纲中安排 09 号铜钥匙开启暗闸，等待作者确认后推进至回收态。",
    beforeSnippet: "| H-04 | 主线伏笔 | 已埋设 | 第 12 章 |",
    afterSnippet: "| H-04 | 主线伏笔 | 待回收确认 | 第 12 章 |",
    isSample: true,
  },
];

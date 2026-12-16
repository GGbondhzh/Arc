import type {
  JobStatus,
  Kind,
  PreferenceRule,
  ProposalStatus,
  Settings,
  StepName,
  StepStatus,
} from "../../shared/domain.ts";
import type { ArcFailure, Entity, ErrorCode, Output } from "../../shared/ipc.ts";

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
export type { Settings };

export const KIND_LABEL: Record<Kind, string> = {
  character: "角色",
  setting: "设定",
  secret: "秘密",
  knowledge: "知情",
  item: "物品",
  hook: "伏笔",
  event: "时间线事件",
  fact: "事实三元组",
  summary: "章节摘要",
};

export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = {
  draft: "草稿",
  verified: "已校验",
  awaiting_author: "待作者确认",
  confirmed: "已确认",
  committed: "已提交落盘",
  reverted: "已撤销",
  rejected: "已驳回",
  stale: "已过期",
};

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  running: "运行中",
  interrupted: "已中断",
  failed: "执行失败",
  ready: "已生成提案",
  cancelled: "已放弃",
};

export const STEP_NAME_LABEL: Record<StepName, string> = {
  "foundation.frame": "建书框架",
  "foundation.cast": "建书角色与伏笔",
  plan: "章节备忘",
  context: "引用检索",
  draft: "正文草稿",
  extract: "事实抽取",
  verify: "规则核验",
  revise: "定向修订",
  propose: "生成提案",
};

export const STEP_STATUS_LABEL: Record<StepStatus, string> = {
  running: "运行中",
  done: "已完成",
  failed: "失败",
  interrupted: "中断",
  outcome_unknown: "结果未知",
};

export const SOURCE_KIND_LABEL: Record<string, string> = {
  entity: "事实实体",
  chapter: "历史章节",
  reference: "参考资料",
  preference: "作者偏好",
};

export const PREFERENCE_TYPE_LABEL: Record<PreferenceRule["type"], string> = {
  avoid_word: "禁用词",
  max_sentence: "句长上限",
  style: "文风规则",
};

export const PREFERENCE_STATUS_LABEL: Record<PreferenceItem["status"], string> = {
  candidate: "待确认候选",
  confirmed: "已生效",
  rejected: "已忽略",
  superseded: "已被替代",
};

export const PREFERENCE_SOURCE_LABEL: Record<PreferenceItem["source"], string> = {
  author: "作者声明",
  edits: "改稿提炼",
  model: "模型建议",
};

export const HOOK_STATUS_LABEL: Record<string, string> = {
  open: "未回收",
  progressing: "推进中",
  deferred: "延后",
  resolved: "已回收",
  superseded: "已替代",
};

export interface HumanEditedDetails {
  committed: string;
  current: string;
}

export interface StaleCitationItem {
  label: string;
  source?: string;
  id?: string;
  usedVersion?: number;
  currentVersion?: number;
}

export interface FormattedError {
  code: ErrorCode | "BRIDGE_UNAVAILABLE" | "UNKNOWN";
  title: string;
  detail: string;
  humanEdited?: HumanEditedDetails;
  problems?: string[];
  staleCitations?: StaleCitationItem[];
  staleProposal?: { proposalId: string; contentHash: string };
}

export function extractHumanEdited(details?: Record<string, unknown>): HumanEditedDetails | undefined {
  if (!details) return undefined;
  const committed = details["committed"];
  const current = details["current"];
  if (typeof committed === "string" && typeof current === "string") {
    return { committed, current };
  }
  return undefined;
}

export function extractStaleCitations(details?: Record<string, unknown>): StaleCitationItem[] | undefined {
  if (!details) return undefined;
  const raw = details["citations"];
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const items: StaleCitationItem[] = raw.map((entry) => {
    if (typeof entry === "string") return { label: entry };
    if (entry && typeof entry === "object") {
      const obj = entry as Record<string, unknown>;
      const label =
        typeof obj["label"] === "string"
          ? obj["label"]
          : typeof obj["id"] === "string"
            ? obj["id"]
            : JSON.stringify(obj);
      const item: StaleCitationItem = { label };
      if (typeof obj["source"] === "string") item.source = obj["source"];
      if (typeof obj["id"] === "string") item.id = obj["id"];
      if (typeof obj["usedVersion"] === "number") item.usedVersion = obj["usedVersion"];
      if (typeof obj["currentVersion"] === "number") item.currentVersion = obj["currentVersion"];
      return item;
    }
    return { label: String(entry) };
  });
  return items;
}

export function formatArcError(error: ArcFailure): FormattedError {
  const problems = Array.isArray(error.details?.["problems"])
    ? error.details["problems"].map((p) => String(p))
    : undefined;

  const base = (title: string): FormattedError => {
    const out: FormattedError = { code: error.code, title, detail: error.message };
    if (problems && problems.length > 0) out.problems = problems;
    return out;
  };

  switch (error.code) {
    case "HUMAN_EDITED": {
      const out = base("你改过这一章，所以没有撤销");
      const he = extractHumanEdited(error.details);
      if (he) out.humanEdited = he;
      return out;
    }
    case "HASH_MISMATCH":
      return base("提案内容与你刚才看到的不一致，已重新加载，请重看后再决定");
    case "STALE": {
      const staleCitations = extractStaleCitations(error.details);
      if (staleCitations) {
        return {
          ...base("提案引用的设定或资料已更新，请核对后选择「仍然确认」或重写"),
          staleCitations,
        };
      }
      return base("真相库或章节已更新，已重新加载，请刷新提案或重看后再决定");
    }
    case "CONFLICT":
      return base("提案涉及的事实已被后续提交改动，无法自动刷新");
    case "NOT_LATEST":
      return base("只能撤销最新一条未撤销的提交");
    case "NOT_AWAITING":
      return base("该提案已不在待确认状态");
    case "ENGINE_RESTARTED":
      return base("引擎在请求中途重启，结果未知；已为你重新加载，确认与撤销重复提交是安全的");
    case "INVALID":
      return base("输入或提案内容校验未通过");
    case "NOT_FOUND":
      return base("未找到对应记录");
    case "FORBIDDEN":
      return base("当前操作仅限作者执行");
    case "INTERNAL":
      return base("引擎内部错误");
  }
}

export function entityTitle(entity: Entity): string {
  switch (entity.kind) {
    case "character":
      return entity.body.name;
    case "setting":
      return entity.body.title;
    case "secret":
      return entity.body.description.slice(0, 36);
    case "knowledge":
      return `${entity.body.characterId} 知晓 ${entity.body.secretId}`;
    case "item":
      return entity.body.name;
    case "hook":
      return entity.body.description.slice(0, 36);
    case "event":
      return `第 ${entity.body.day} 日 · 第 ${entity.body.chapter} 章`;
    case "fact":
      return `${entity.body.subject} · ${entity.body.predicate}`;
    case "summary":
      return `第 ${entity.body.chapter} 章摘要`;
  }
}

export function entitySummary(entity: Entity): string {
  switch (entity.kind) {
    case "character":
      return entity.body.traits.length > 0
        ? `${entity.body.traits.join(" / ")}${entity.body.notes ? ` · ${entity.body.notes}` : ""}`
        : entity.body.notes || "暂无备注";
    case "setting":
      return entity.body.body;
    case "secret":
      return entity.body.description;
    case "knowledge":
      return `自第 ${entity.body.sinceChapter} 章起知情`;
    case "item":
      return entity.body.holderId ? `当前持有者：${entity.body.holderId}` : "当前无明确持有者";
    case "hook":
      return `[${HOOK_STATUS_LABEL[entity.body.status] ?? entity.body.status}] 第 ${entity.body.plantedChapter} 章埋设${
        entity.body.dueByChapter !== null ? ` · 预计第 ${entity.body.dueByChapter} 章回收` : ""
      }`;
    case "event":
      return `${entity.body.flashback ? "【回忆】" : ""}${entity.body.description}`;
    case "fact":
      return `${entity.body.object}（第 ${entity.body.fromChapter} 章起${
        entity.body.untilChapter !== null ? `至第 ${entity.body.untilChapter} 章` : ""
      }）`;
    case "summary":
      return entity.body.events;
  }
}

export function formatPreferenceRule(rule: PreferenceRule): { title: string; detail: string } {
  switch (rule.type) {
    case "avoid_word":
      return { title: `禁用词「${rule.word}」`, detail: `正文中避免出现「${rule.word}」。` };
    case "max_sentence":
      return { title: `单句不超过 ${rule.chars} 字`, detail: `控制句长上限在 ${rule.chars} 字以内。` };
    case "style":
      return { title: rule.topic, detail: rule.instruction };
  }
}

export function formatBodyPreview(value: unknown): string {
  if (value === null || value === undefined) return "（无 / 删除）";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

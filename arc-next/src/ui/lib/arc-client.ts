import type {
  ApiProvider,
  BackendName,
  Dimension,
  Effort,
  EvalGroup,
  EvalStage,
  JobStatus,
  Kind,
  Language,
  Patch,
  PreferenceRule,
  ProposalStatus,
  Review,
  Score,
  Settings,
  Stage,
  StageChoice,
  StepName,
  StepStatus,
} from "../../shared/domain.ts";
import type { ArcFailure, Entity, ErrorCode, EvalRun, KeyStatus, KeyTestErrorKind, KeyTestResult, Output } from "../../shared/ipc.ts";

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

export const EVAL_GROUP_LABEL: Record<EvalGroup, string> = {
  regression: "回归集",
  backlog: "待修集",
  safety: "安全集",
  holdout: "留出集",
};

export const EVAL_STAGE_LABEL: Record<EvalStage, string> = {
  host: "宿主规则",
  extract: "事实抽取",
  review: "四路核验",
};

export const EVAL_KIND_LABEL: Record<EvalRun["kind"], string> = {
  cases: "用例评测",
  improve: "自改进（RSI）",
  judge: "Judge 校准",
  replay: "抽取复测",
};

export const EVAL_STATUS_LABEL: Record<EvalRun["status"], string> = {
  running: "运行中",
  done: "已完成",
  failed: "失败",
  stopped: "已停止",
};

export const TUNING_STATUS_LABEL: Record<TuningVersion["status"], string> = {
  candidate: "待批准候选",
  active: "生效中",
  rejected: "已驳回",
  inactive: "历史版本",
};

export const JUDGE_ASPECT_LABEL: Record<JudgeIssue["aspect"], string> = {
  plot: "情节",
  character: "人物",
  dialogue: "对白",
  prose: "文笔",
  pace: "节奏",
};

export const JUDGE_SCORE_LABEL: Record<Score, string> = {
  0: "0 分 · 不可用",
  1: "1 分 · 需修改",
  2: "2 分 · 可直接用",
};

export const WRITER_LABEL: Record<JudgeSample["writer"], string> = {
  claude: "Claude",
  agy: "agy",
  deepseek: "DeepSeek",
  gemini: "Gemini",
  author: "作者手写",
  unknown: "未知",
};

export function formatPatchSummary(patch: Patch | null): string {
  if (!patch) return "内置初始配置";
  switch (patch.target) {
    case "note":
      return patch.text
        ? `${patch.stage} 附加说明：「${patch.text}」`
        : `清空 ${patch.stage} 附加说明`;
    case "skills":
      return `${patch.stage} Skill 列表 → ${patch.files.join("、")}`;
    case "recall":
      return `召回片段上限 → ${patch.maxPassages}`;
  }
}

export function locateQuoteRange(text: string, quote: string): { start: number; end: number } | null {
  const q = quote.trim();
  if (!q) return null;
  const idx = text.indexOf(q);
  if (idx === -1) return null;
  return { start: idx, end: idx + q.length };
}

export const API_PROVIDER_LABEL: Record<ApiProvider, string> = {
  deepseek: "DeepSeek",
  gemini: "Gemini",
};

export const API_PROVIDER_META: Record<ApiProvider, { name: string; endpoint: string; hint: string }> = {
  deepseek: {
    name: "DeepSeek",
    endpoint: "api.deepseek.com",
    hint: "按量计费 · 检测时查询账户余额",
  },
  gemini: {
    name: "Gemini",
    endpoint: "generativelanguage.googleapis.com",
    hint: "免费层按 ¥0 记账 · 最小请求验证",
  },
};

export const KEY_TEST_ERROR_LABEL: Record<KeyTestErrorKind, string> = {
  invalid_key: "Key 无效",
  network: "网络异常",
  rate_limit: "限流 / 503",
  timeout: "请求超时",
  other: "连接异常",
};

export type KeyCardState = "unconfigured" | "untested" | "ok" | "failed";

export const KEY_CARD_STATE_LABEL: Record<KeyCardState, string> = {
  unconfigured: "未配置",
  untested: "已配置未检测",
  ok: "连接正常",
  failed: "连接失败",
};

export function getKeyCardState(saved: boolean, result: KeyTestResult | null | undefined): KeyCardState {
  if (!saved) return "unconfigured";
  if (!result) return "untested";
  return result.ok ? "ok" : "failed";
}

export function formatCheckedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatCny(
  cny: number,
  options?: { backend?: string; unknown?: boolean },
): string {
  const isGemini = options?.backend?.startsWith("gemini") ?? false;
  if (cny === 0 && isGemini) return "¥0（免费层）";
  const base = `¥${cny.toFixed(4)}`;
  return options?.unknown ? `${base}（按上限估计）` : base;
}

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
  localize: "设定英译",
  plan: "章节备忘",
  context: "引用检索",
  draft: "正文草稿",
  extract: "事实抽取",
  verify: "规则核验",
  revise: "定向修订",
  "review.character": "人设核验",
  "review.hook": "伏笔核验",
  "review.timeline": "时间线核验",
  "review.style": "文风核验",
  propose: "生成提案",
};

export const STAGE_LABEL: Record<Stage, { name: string; desc: string }> = {
  "foundation.frame": { name: "建书框架", desc: "世界观主线与分卷骨架" },
  "foundation.cast": { name: "建书角色与伏笔", desc: "初始角色、书规与开篇伏笔" },
  localize: { name: "设定英译", desc: "en-zh 模式下同步英文设定" },
  plan: { name: "章节备忘", desc: "本章目标、冲突与伏笔推进" },
  draft: { name: "正文草稿", desc: "长篇中文正文写作" },
  extract: { name: "事实抽取", desc: "从正文抽取结构化事实变更" },
  revise: { name: "定向修订", desc: "按核验问题定向修改草稿" },
  review: { name: "四路并行核验", desc: "人设 / 伏笔 / 时间线 / 文风" },
};

export const LANGUAGE_LABEL: Record<Language, { title: string; desc: string }> = {
  zh: {
    title: "中文直写",
    desc: "设定、提示词与正文全部使用中文。",
  },
  "en-zh": {
    title: "英文设定直出中文",
    desc: "英文指令/设定 + 中文人名术语对照表，正文直接输出中文（无回译损耗）。",
  },
};

export const DIMENSION_LABEL: Record<Dimension, string> = {
  character: "人设",
  hook: "伏笔",
  timeline: "时间线",
  style: "文风",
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
  blockingIssues?: Array<{ code: string; message: string; quote?: string | null; fact?: string | null }>;
  blockingProposal?: { proposalId: string; contentHash: string };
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
    case "CONFLICT": {
      const rawIssues = error.details?.["issues"];
      if (Array.isArray(rawIssues) && rawIssues.length > 0) {
        const blockingIssues = rawIssues
          .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
          .map((obj) => ({
            code: typeof obj["code"] === "string" ? obj["code"] : "BLOCK",
            message: typeof obj["message"] === "string" ? obj["message"] : JSON.stringify(obj),
            quote: typeof obj["quote"] === "string" ? obj["quote"] : null,
            fact: typeof obj["fact"] === "string" ? obj["fact"] : null,
          }));
        return {
          ...base("存在阻断级核验问题，须填写放行理由后方可确认"),
          blockingIssues,
        };
      }
      return base("提案涉及的事实已被后续提交改动，无法自动刷新");
    }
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
    case "KEY_STORE":
      return base("macOS 钥匙串未能保存或读取密钥，本次未保存");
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

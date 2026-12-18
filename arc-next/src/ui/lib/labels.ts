import type {
  ApiProvider,
  Dimension,
  EvalGroup,
  EvalStage,
  JobStatus,
  Kind,
  Language,
  PreferenceRule,
  ProposalStatus,
  Score,
  Stage,
  StepName,
  StepStatus,
} from "../../shared/domain.ts";
import type { EvalRun, KeyTestErrorKind } from "../../shared/ipc.ts";
import type { JudgeIssue, JudgeSample, PreferenceItem, TuningVersion } from "./types.ts";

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

export const API_PROVIDER_LABEL: Record<ApiProvider, string> = {
  deepseek: "DeepSeek",
  gemini: "Gemini",
};

export const API_PROVIDER_META: Record<ApiProvider, { name: string; endpoint: string; hint: string }> = {
  deepseek: {
    name: "DeepSeek",
    endpoint: "api.deepseek.com",
    hint: "按用量付费，检测连接时会显示余额",
  },
  gemini: {
    name: "Gemini",
    endpoint: "generativelanguage.googleapis.com",
    hint: "有免费额度",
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

export const KIND_LABEL: Record<Kind, string> = {
  character: "角色",
  setting: "设定",
  secret: "秘密",
  knowledge: "谁知道什么",
  item: "物品",
  hook: "伏笔",
  event: "时间线",
  fact: "事实",
  summary: "章节摘要",
  outline: "章纲",
};

export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = {
  draft: "草稿",
  verified: "已校验",
  awaiting_author: "等你过目",
  confirmed: "已确认",
  committed: "已采用",
  reverted: "已撤回",
  rejected: "已放弃",
  stale: "设定已变",
};

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  running: "写作中",
  interrupted: "已暂停",
  failed: "出错了",
  ready: "已写好",
  cancelled: "已放弃",
};

export const STEP_NAME_LABEL: Record<StepName, string> = {
  "foundation.frame": "建书框架",
  "foundation.cast": "建书角色与伏笔",
  outline: "分卷章纲",
  recap: "上一卷回顾",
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
  outline: { name: "分卷章纲", desc: "进入新一卷时逐章规划要写什么" },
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
    desc: "构思和正文都用中文。",
  },
  "en-zh": {
    title: "英文设定直出中文",
    desc: "用英文构思，直接写出中文正文；部分 AI 这样写效果更好。",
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
  entity: "故事设定",
  chapter: "前文章节",
  reference: "资料",
  preference: "你的偏好",
};

export const PREFERENCE_TYPE_LABEL: Record<PreferenceRule["type"], string> = {
  avoid_word: "禁用词",
  max_sentence: "句长上限",
  style: "文风规则",
};

export const PREFERENCE_STATUS_LABEL: Record<PreferenceItem["status"], string> = {
  candidate: "建议（待你确认）",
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

export type EntityKind = "character" | "setting" | "secret" | "hook" | "timeline";

export interface TruthEntityVersion {
  version: number;
  commitId: string;
  revision: number;
  changedAt: string;
  summary: string;
  proposalId?: string;
}

export interface TruthEntity {
  bookId: string;
  kind: EntityKind;
  entityId: string;
  title: string;
  subtitle: string;
  version: number;
  summary: string;
  body: string;
  tags: string[];
  updatedAt: string;
  history: TruthEntityVersion[];
}

export type ProposalStatus =
  | "draft"
  | "verified"
  | "awaiting_author"
  | "confirmed"
  | "committed"
  | "reverted"
  | "rejected"
  | "stale";

export interface ProposalDiff {
  entityKind: EntityKind;
  entityId: string;
  entityTitle: string;
  field: string;
  before: string;
  after: string;
  operation: "create" | "update" | "resolve";
}

export interface ProposalEvidence {
  kind: "chapter_excerpt" | "truth_entity" | "audit_rule";
  label: string;
  ref: string;
  excerpt: string;
}

export interface ProposalConflict {
  code: string;
  severity: "blocking" | "warning";
  message: string;
  ref?: string;
}

export interface HumanEditedMeta {
  expectedHash: string;
  actualHash: string;
  filePath: string;
}

export interface ProposalItem {
  id: string;
  bookId: string;
  chapter: number;
  title: string;
  baseRevision: number;
  status: ProposalStatus;
  contentHash: string;
  summary: string;
  diffs: ProposalDiff[];
  evidence: ProposalEvidence[];
  conflicts: ProposalConflict[];
  createdAt: string;
  committedAt?: string;
  commitId?: string;
  commitRevision?: number;
  humanEditedAfterCommit?: boolean;
  humanEditedMeta?: HumanEditedMeta;
  decisionNote?: string;
  overrideCodes?: string[];
}

export type PreferenceCategory = "banned_word" | "style_rule" | "pacing";
export type PreferenceStatus = "candidate" | "confirmed" | "rejected";

export interface AuthorPreference {
  id: string;
  category: PreferenceCategory;
  label: string;
  content: string;
  rationale: string;
  sourceBook: string;
  sourceChapter: number;
  status: PreferenceStatus;
  createdAt: string;
  decidedAt?: string;
}

export interface BookMeta {
  id: string;
  title: string;
  currentRevision: number;
  committedChapters: number;
  updatedAt: string;
}

export type R1ErrorCode =
  | "ARC_UNRESOLVED_CONFLICTS"
  | "ARC_PROPOSAL_STALE"
  | "ARC_HUMAN_EDITED"
  | "ARC_REVERT_NOT_LATEST"
  | "ARC_ILLEGAL_TRANSITION"
  | "ARC_NOT_FOUND";

export class R1Error extends Error {
  readonly code: R1ErrorCode;
  readonly details: Record<string, string> | undefined;

  constructor(code: R1ErrorCode, message: string, details?: Record<string, string>) {
    super(message);
    this.name = "R1Error";
    this.code = code;
    this.details = details;
  }
}

export interface R1Snapshot {
  book: BookMeta;
  entities: TruthEntity[];
  proposals: ProposalItem[];
  preferences: AuthorPreference[];
  source: "mock";
}

export interface ApproveOptions {
  overrideCodes?: string[];
  note?: string;
}

export interface RejectOptions {
  note?: string;
}

export interface R1Client {
  getSnapshot(): R1Snapshot;
  approveProposal(id: string, options?: ApproveOptions): R1Snapshot;
  rejectProposal(id: string, options?: RejectOptions): R1Snapshot;
  revertProposal(id: string): R1Snapshot;
  decidePreference(id: string, decision: "confirm" | "reject"): R1Snapshot;
  resetMock(): R1Snapshot;
}

export const ENTITY_KIND_LABEL: Record<EntityKind, string> = {
  character: "角色",
  setting: "设定",
  secret: "秘密",
  hook: "伏笔",
  timeline: "时间线",
};

export const PROPOSAL_STATUS_LABEL: Record<ProposalStatus, string> = {
  draft: "草稿",
  verified: "已校验",
  awaiting_author: "待作者确认",
  confirmed: "已确认",
  committed: "已提交落盘",
  reverted: "已撤销",
  rejected: "已拒绝",
  stale: "已过时",
};

export const PREFERENCE_CATEGORY_LABEL: Record<PreferenceCategory, string> = {
  banned_word: "禁用词",
  style_rule: "文风规则",
  pacing: "节奏偏好",
};

export function formatR1Error(err: unknown): { code: string; title: string; detail: string } {
  if (err instanceof R1Error) {
    switch (err.code) {
      case "ARC_UNRESOLVED_CONFLICTS":
        return {
          code: err.code,
          title: "存在阻断级冲突，不能直接确认",
          detail: err.message,
        };
      case "ARC_PROPOSAL_STALE":
        return {
          code: err.code,
          title: "提案基线版本已过期（Stale）",
          detail: err.message,
        };
      case "ARC_HUMAN_EDITED":
        return {
          code: err.code,
          title: "检测到作者手工编辑，已保护并阻断撤销",
          detail: err.message,
        };
      case "ARC_REVERT_NOT_LATEST":
        return {
          code: err.code,
          title: "仅允许撤销最新一次提交",
          detail: err.message,
        };
      case "ARC_ILLEGAL_TRANSITION":
        return {
          code: err.code,
          title: "当前状态不允许该操作",
          detail: err.message,
        };
      case "ARC_NOT_FOUND":
        return {
          code: err.code,
          title: "未找到对应记录",
          detail: err.message,
        };
    }
  }
  const message = err instanceof Error ? err.message : String(err);
  return { code: "UNKNOWN", title: "操作未完成", detail: message };
}

function buildInitialSnapshot(): R1Snapshot {
  const book: BookMeta = {
    id: "book-bronze-tide",
    title: "青铜潮汐",
    currentRevision: 13,
    committedChapters: 13,
    updatedAt: "2026-12-16 15:42",
  };

  const entities: TruthEntity[] = [
    {
      bookId: book.id,
      kind: "character",
      entityId: "char-lin-yan",
      title: "林砚",
      subtitle: "主角 · 港口钟表匠学徒",
      version: 3,
      summary: "左腕留有潮汐铜印，第 13 章后已确认能听见沉钟低鸣。",
      body: "林砚出身旧港南区修表铺，习惯用秒针停顿判断潮位。第 12 章在灯塔地下室接触青铜指针后，左腕浮现暗红铜印；第 13 章夜潮来临时，确认铜印会在沉钟敲响前三分钟发烫。",
      tags: ["主角", "铜印", "旧港南区"],
      updatedAt: "2026-12-16 15:10",
      history: [
        {
          version: 3,
          commitId: "cmt-013",
          revision: 13,
          changedAt: "2026-12-16 15:10",
          summary: "确认左腕铜印在沉钟敲响前三分钟发烫",
          proposalId: "prop-013",
        },
        {
          version: 2,
          commitId: "cmt-012",
          revision: 12,
          changedAt: "2026-12-16 13:45",
          summary: "灯塔地下室接触青铜指针，左腕出现暗红铜印",
          proposalId: "prop-012",
        },
        {
          version: 1,
          commitId: "cmt-001",
          revision: 1,
          changedAt: "2026-12-15 20:10",
          summary: "初始角色卡建档：南区修表铺学徒",
        },
      ],
    },
    {
      bookId: book.id,
      kind: "character",
      entityId: "char-shen-chi",
      title: "沈迟",
      subtitle: "海事档案员 · 怀疑林砚身世",
      version: 2,
      summary: "掌握三十年前沉船清单，目前尚未向林砚公开第三页。",
      body: "沈迟表面在旧港海事局整理潮汐表，实则追查祖父失踪案。第 10 章与林砚在旧栈桥初次交手，认定林砚手中的怀表属于沉船「白鹭号」。",
      tags: ["海事局", "白鹭号"],
      updatedAt: "2026-12-16 11:20",
      history: [
        {
          version: 2,
          commitId: "cmt-010",
          revision: 10,
          changedAt: "2026-12-16 11:20",
          summary: "确认沈迟认出林砚怀表来自白鹭号",
        },
        {
          version: 1,
          commitId: "cmt-003",
          revision: 3,
          changedAt: "2026-12-15 21:05",
          summary: "海事档案员初登场",
        },
      ],
    },
    {
      bookId: book.id,
      kind: "setting",
      entityId: "set-sunken-bell",
      title: "沉钟潮汐律",
      subtitle: "世界观核心硬规则",
      version: 2,
      summary: "每逢朔望大潮，海底青铜钟自鸣三声，旧港所有机械表停摆 90 秒。",
      body: "铁律约束：机械表停摆仅在朔望大潮子时发生，且只影响含青铜齿轮的旧式钟表，石英表不受影响。任何章节不得写出普通小潮触发停摆。",
      tags: ["硬规则", "朔望大潮"],
      updatedAt: "2026-12-16 10:02",
      history: [
        {
          version: 2,
          commitId: "cmt-008",
          revision: 8,
          changedAt: "2026-12-16 10:02",
          summary: "补充石英表不受停摆影响的边界条件",
        },
        {
          version: 1,
          commitId: "cmt-001",
          revision: 1,
          changedAt: "2026-12-15 20:10",
          summary: "确立朔望大潮子时沉钟自鸣规则",
        },
      ],
    },
    {
      bookId: book.id,
      kind: "secret",
      entityId: "sec-heron-manifest",
      title: "白鹭号第三页舱单",
      subtitle: "核心秘密 · 仅沈迟知晓",
      version: 1,
      summary: "舱单记录了一具无铭文青铜钟胚，签收人为林砚失踪的父亲。",
      body: "信息隔离边界：林砚截至第 13 章仍不知晓父亲签收过钟胚；沈迟只在独白与密室档案中触及此事，对话中不可提前泄露。",
      tags: ["信息隔离", "高敏感"],
      updatedAt: "2026-12-15 22:30",
      history: [
        {
          version: 1,
          commitId: "cmt-005",
          revision: 5,
          changedAt: "2026-12-15 22:30",
          summary: "录入白鹭号第三页舱单秘密与知情范围",
        },
      ],
    },
    {
      bookId: book.id,
      kind: "hook",
      entityId: "hook-brass-key",
      title: "七号防波堤锈钥匙",
      subtitle: "未回收伏笔 · 埋设于第 4 章",
      version: 1,
      summary: "林砚在防波堤缝隙拾得刻有「七」字的铜钥匙，尚未找到对应锁孔。",
      body: "计划在第 14–16 章于旧灯塔水门处回收。需确保钥匙一直在林砚风衣内袋中，未在前期遗失。",
      tags: ["待回收", "灯塔水门"],
      updatedAt: "2026-12-15 21:40",
      history: [
        {
          version: 1,
          commitId: "cmt-004",
          revision: 4,
          changedAt: "2026-12-15 21:40",
          summary: "第 4 章埋设锈钥匙伏笔",
        },
      ],
    },
    {
      bookId: book.id,
      kind: "timeline",
      entityId: "tl-day-07",
      title: "第七日 · 望月子时大潮",
      subtitle: "主线时间锚点",
      version: 2,
      summary: "第 12–13 章连续发生在第七日深夜，距下一次大潮还有 14 天。",
      body: "时间连续性：第 12 章 23:10 灯塔地下室 → 第 13 章 00:00 沉钟三鸣与停摆 90 秒 → 第 14 章须承接 00:15 退潮后雾港。",
      tags: ["连续性锚点"],
      updatedAt: "2026-12-16 15:10",
      history: [
        {
          version: 2,
          commitId: "cmt-013",
          revision: 13,
          changedAt: "2026-12-16 15:10",
          summary: "锁定第 13 章结束时刻为第七日 00:15",
          proposalId: "prop-013",
        },
        {
          version: 1,
          commitId: "cmt-012",
          revision: 12,
          changedAt: "2026-12-16 13:45",
          summary: "确立第七日 23:10 灯塔入夜时间点",
          proposalId: "prop-012",
        },
      ],
    },
  ];

  const proposals: ProposalItem[] = [
    {
      id: "prop-014",
      bookId: book.id,
      chapter: 14,
      title: "第 14 章提案：旧灯塔水门与锈钥匙回收",
      baseRevision: 13,
      status: "awaiting_author",
      contentHash: "a94f3c81e0b27d4196c8e41f92a7b0d55e1c3f4a8b7d9e2c1a0f5b6d8e4c2a19",
      summary: "回收第 4 章埋设的锈钥匙伏笔，更新林砚对水门铭文的发现；零阻断冲突。",
      createdAt: "2026-12-16 16:05",
      diffs: [
        {
          entityKind: "hook",
          entityId: "hook-brass-key",
          entityTitle: "七号防波堤锈钥匙",
          field: "状态与说明",
          operation: "resolve",
          before: "未回收伏笔：尚未找到对应锁孔。",
          after: "已回收（第 14 章）：插入旧灯塔水门暗锁，开启潮汐观测井通道。",
        },
        {
          entityKind: "character",
          entityId: "char-lin-yan",
          entityTitle: "林砚",
          field: "行动轨迹",
          operation: "update",
          before: "第 13 章确认铜印会在沉钟敲响前三分钟发烫。",
          after: "第 14 章 00:20 凭锈钥匙打开旧灯塔水门，首次见到观测井内壁的钟胚拓片。",
        },
      ],
      evidence: [
        {
          kind: "chapter_excerpt",
          label: "第 14 章草稿 · 第 3 节",
          ref: "chapters/ch014.draft.md#L48-L62",
          excerpt: "「锈迹在海水里松动了一寸，刻着『七』字的齿牙刚好咬住水门内侧的铜簧。」",
        },
        {
          kind: "truth_entity",
          label: "伏笔对照 · hook-brass-key@v1",
          ref: "entity_versions/hook-brass-key#v1",
          excerpt: "计划在第 14–16 章于旧灯塔水门处回收，钥匙一直在风衣内袋。",
        },
      ],
      conflicts: [],
    },
    {
      id: "prop-015",
      bookId: book.id,
      chapter: 15,
      title: "第 15 章提案：沈迟提前摊牌白鹭号舱单",
      baseRevision: 13,
      status: "awaiting_author",
      contentHash: "7c12d84f9e30a65b12e4f8c90a3b7d6e5f4a3c2b1d0e9f8a7b6c5d4e3f2a1b0c",
      summary: "草案拟让沈迟在码头直接向林砚出示第三页舱单，触发秘密边界阻断告警。",
      createdAt: "2026-12-16 16:12",
      diffs: [
        {
          entityKind: "secret",
          entityId: "sec-heron-manifest",
          entityTitle: "白鹭号第三页舱单",
          field: "知情范围",
          operation: "update",
          before: "仅沈迟知晓，对话中不可提前泄露。",
          after: "林砚与沈迟共同知晓：沈迟在第八日清晨于码头摊牌第三页舱单。",
        },
      ],
      evidence: [
        {
          kind: "audit_rule",
          label: "审计规则 · 秘密边界校验",
          ref: "audit/secret-boundary#sec-heron-manifest",
          excerpt: "当前实体 sec-heron-manifest 标注为「信息隔离 / 高敏感」，需作者显式确认放行方可破除隔离。",
        },
      ],
      conflicts: [
        {
          code: "ARC_AUDIT_SECRET_LEAK",
          severity: "blocking",
          message: "提前向林砚泄露「白鹭号第三页舱单」，与当前真相卡信息隔离约束冲突。",
          ref: "sec-heron-manifest@v1",
        },
      ],
    },
    {
      id: "prop-013",
      bookId: book.id,
      chapter: 13,
      title: "第 13 章提案：望月子时沉钟三鸣",
      baseRevision: 12,
      status: "committed",
      contentHash: "3f8a91c0d4e2b7a6c5d8e9f0123456789abcdef0123456789abcdef012345678",
      summary: "已确认并写入真相库（revision 13）；为最新提交，支持一键撤销回滚。",
      createdAt: "2026-12-16 15:02",
      committedAt: "2026-12-16 15:10",
      commitId: "cmt-013",
      commitRevision: 13,
      humanEditedAfterCommit: false,
      diffs: [
        {
          entityKind: "character",
          entityId: "char-lin-yan",
          entityTitle: "林砚",
          field: "铜印触发规律",
          operation: "update",
          before: "左腕出现暗红铜印，触发条件未明。",
          after: "确认左腕铜印会在沉钟敲响前三分钟发烫。",
        },
      ],
      evidence: [
        {
          kind: "chapter_excerpt",
          label: "第 13 章正文 · 第 2 节",
          ref: "chapters/ch013.md#L19-L31",
          excerpt: "「怀表秒针卡在十二点整前三格时，腕骨下方先烧了起来。」",
        },
      ],
      conflicts: [],
    },
    {
      id: "prop-012",
      bookId: book.id,
      chapter: 12,
      title: "第 12 章提案：灯塔地下室青铜指针",
      baseRevision: 11,
      status: "committed",
      contentHash: "8b4e2f109a7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e",
      summary: "已提交落盘，但作者随后手工润色了正文文件，撤销将触发防覆盖保护。",
      createdAt: "2026-12-16 13:30",
      committedAt: "2026-12-16 13:45",
      commitId: "cmt-012",
      commitRevision: 12,
      humanEditedAfterCommit: true,
      humanEditedMeta: {
        expectedHash: "8b4e2f109a7c6d5e",
        actualHash: "d419f7a2c088e31b",
        filePath: "chapters/ch012.md",
      },
      diffs: [
        {
          entityKind: "character",
          entityId: "char-lin-yan",
          entityTitle: "林砚",
          field: "铜印来源",
          operation: "update",
          before: "普通修表学徒，无异象。",
          after: "灯塔地下室接触青铜指针，左腕出现暗红铜印。",
        },
      ],
      evidence: [
        {
          kind: "chapter_excerpt",
          label: "第 12 章正文（已手工修订）",
          ref: "chapters/ch012.md#L88-L102",
          excerpt: "「指腹刚擦过铜针边缘，一圈暗红印记便沿着腕纹渗了出来。」",
        },
      ],
      conflicts: [],
    },
    {
      id: "prop-011",
      bookId: book.id,
      chapter: 11,
      title: "第 11 章旧版备选提案：雨夜栈桥重逢",
      baseRevision: 10,
      status: "stale",
      contentHash: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b",
      summary: "基于 revision 10 生成，但真相库已推进至 revision 13，已自动标记为过时。",
      createdAt: "2026-12-16 11:55",
      diffs: [
        {
          entityKind: "character",
          entityId: "char-shen-chi",
          entityTitle: "沈迟",
          field: "立场备注",
          operation: "update",
          before: "怀疑林砚身世，保持试探。",
          after: "在雨夜栈桥提出结盟。",
        },
      ],
      evidence: [
        {
          kind: "audit_rule",
          label: "基线校验 · ARC_PROPOSAL_STALE",
          ref: "proposals/prop-011#baseRevision=10",
          excerpt: "提案基线版本 r10 落后于当前真相库 r13，需重新生成后再审阅。",
        },
      ],
      conflicts: [],
    },
  ];

  const preferences: AuthorPreference[] = [
    {
      id: "pref-001",
      category: "banned_word",
      label: "禁用「不由得 / 心中一凛」套话",
      content: "避免使用「不由得」「心中一凛」「眼神微眯」等高频网文套话，改用具体肢体与环境动作替代。",
      rationale: "作者在第 12 章手工改稿中连续删去 4 处同类心理套话。",
      sourceBook: "青铜潮汐",
      sourceChapter: 12,
      status: "candidate",
      createdAt: "2026-12-16 14:15",
    },
    {
      id: "pref-002",
      category: "style_rule",
      label: "海雾场景优先听觉与金属触感",
      content: "描写旧港夜雾或码头场景时，优先使用钟声、铁链摩擦、潮气锈味等感官细节，少用抽象形容词。",
      rationale: "从第 11–13 章作者保留率最高的段落中提炼。",
      sourceBook: "青铜潮汐",
      sourceChapter: 13,
      status: "candidate",
      createdAt: "2026-12-16 15:20",
    },
    {
      id: "pref-003",
      category: "pacing",
      label: "章尾保留 1 句悬念收束",
      content: "每章结尾控制在短句收束，不追加总结性旁白或说教式感慨。",
      rationale: "第 10、12、13 章作者均删去了末尾两句解释性旁白。",
      sourceBook: "青铜潮汐",
      sourceChapter: 13,
      status: "candidate",
      createdAt: "2026-12-16 15:28",
    },
    {
      id: "pref-004",
      category: "style_rule",
      label: "对话不堆叠情绪副词",
      content: "对白标签尽量简洁，少用「冷冷地说道」「愤怒地咆哮道」，让台词本身传递情绪。",
      rationale: "已由作者确认并跨书生效。",
      sourceBook: "青铜潮汐",
      sourceChapter: 6,
      status: "confirmed",
      createdAt: "2026-12-15 22:00",
      decidedAt: "2026-12-15 22:18",
    },
    {
      id: "pref-005",
      category: "banned_word",
      label: "禁用现代网络流行梗",
      content: "近现代海港悬疑语境下禁止出现「社死」「破防」「绷不住」等当代网络热词。",
      rationale: "已由作者确认并跨书生效。",
      sourceBook: "青铜潮汐",
      sourceChapter: 2,
      status: "confirmed",
      createdAt: "2026-12-15 20:40",
      decidedAt: "2026-12-15 20:45",
    },
  ];

  return { book, entities, proposals, preferences, source: "mock" };
}

function cloneSnapshot(snapshot: R1Snapshot): R1Snapshot {
  return structuredClone(snapshot);
}

export function createMockR1Client(): R1Client {
  let state = buildInitialSnapshot();

  return {
    getSnapshot() {
      return cloneSnapshot(state);
    },

    approveProposal(id, options) {
      const proposal = state.proposals.find((p) => p.id === id);
      if (!proposal) {
        throw new R1Error("ARC_NOT_FOUND", `找不到提案 ${id}`);
      }
      if (proposal.status === "stale") {
        throw new R1Error(
          "ARC_PROPOSAL_STALE",
          `提案基线为 r${proposal.baseRevision}，当前真相库已推进至 r${state.book.currentRevision}，请基于最新真相重新生成。`,
        );
      }
      if (proposal.status !== "awaiting_author") {
        throw new R1Error(
          "ARC_ILLEGAL_TRANSITION",
          `提案当前状态为「${PROPOSAL_STATUS_LABEL[proposal.status]}」，只有待作者确认的提案才能确认提交。`,
        );
      }

      const blocking = proposal.conflicts.filter((c) => c.severity === "blocking");
      const overridden = new Set(options?.overrideCodes ?? []);
      const unresolved = blocking.filter((c) => !overridden.has(c.code));
      if (unresolved.length > 0) {
        throw new R1Error(
          "ARC_UNRESOLVED_CONFLICTS",
          `仍有 ${unresolved.length} 项阻断冲突未显式放行：${unresolved.map((c) => c.code).join("、")}。`,
        );
      }

      const nextRev = state.book.currentRevision + 1;
      const now = "刚刚";
      const commitId = `cmt-${String(nextRev).padStart(3, "0")}`;

      proposal.status = "committed";
      proposal.committedAt = now;
      proposal.commitId = commitId;
      proposal.commitRevision = nextRev;
      proposal.humanEditedAfterCommit = false;
      if (options?.note) proposal.decisionNote = options.note;
      if (options?.overrideCodes && options.overrideCodes.length > 0) {
        proposal.overrideCodes = [...options.overrideCodes];
      }

      state.book.currentRevision = nextRev;
      state.book.committedChapters = Math.max(state.book.committedChapters, proposal.chapter);
      state.book.updatedAt = now;

      for (const diff of proposal.diffs) {
        const entity = state.entities.find(
          (e) => e.entityId === diff.entityId && e.kind === diff.entityKind,
        );
        if (entity) {
          const nextVer = entity.version + 1;
          entity.version = nextVer;
          entity.summary = diff.after;
          entity.body = `${entity.body}\n\n[r${nextRev} · 提案 ${proposal.id}] ${diff.after}`;
          entity.updatedAt = now;
          entity.history.unshift({
            version: nextVer,
            commitId,
            revision: nextRev,
            changedAt: now,
            summary: `${diff.field}：${diff.after}`,
            proposalId: proposal.id,
          });
        }
      }

      // Mark any other awaiting_author proposals with older baseRevision as stale
      for (const other of state.proposals) {
        if (other.id !== proposal.id && other.status === "awaiting_author" && other.baseRevision < nextRev) {
          other.status = "stale";
        }
      }

      return cloneSnapshot(state);
    },

    rejectProposal(id, options) {
      const proposal = state.proposals.find((p) => p.id === id);
      if (!proposal) {
        throw new R1Error("ARC_NOT_FOUND", `找不到提案 ${id}`);
      }
      if (proposal.status !== "awaiting_author" && proposal.status !== "stale") {
        throw new R1Error(
          "ARC_ILLEGAL_TRANSITION",
          `提案当前状态为「${PROPOSAL_STATUS_LABEL[proposal.status]}」，不可拒绝。`,
        );
      }
      proposal.status = "rejected";
      if (options?.note) proposal.decisionNote = options.note;
      return cloneSnapshot(state);
    },

    revertProposal(id) {
      const proposal = state.proposals.find((p) => p.id === id);
      if (!proposal) {
        throw new R1Error("ARC_NOT_FOUND", `找不到提案 ${id}`);
      }
      if (proposal.status !== "committed") {
        throw new R1Error(
          "ARC_ILLEGAL_TRANSITION",
          `仅已提交落盘的提案可执行撤销，当前状态为「${PROPOSAL_STATUS_LABEL[proposal.status]}」。`,
        );
      }
      if (proposal.humanEditedAfterCommit) {
        const meta = proposal.humanEditedMeta;
        const hashHint = meta
          ? `文件 ${meta.filePath} 当前哈希 ${meta.actualHash} 与提交哈希 ${meta.expectedHash} 不一致，已阻止自动回滚以保护你的修改。`
          : "该章节在提交后被作者手工修改，已阻止自动回滚以保护你的修改。";
        throw new R1Error("ARC_HUMAN_EDITED", hashHint, meta ? { ...meta } : undefined);
      }
      if (proposal.commitRevision !== state.book.currentRevision) {
        throw new R1Error(
          "ARC_REVERT_NOT_LATEST",
          `该提案对应 r${proposal.commitRevision ?? "?"}，并非当前最新提交 r${state.book.currentRevision}，请先撤销更新的提交。`,
        );
      }

      proposal.status = "reverted";
      const prevRev = Math.max(0, state.book.currentRevision - 1);
      state.book.currentRevision = prevRev;
      state.book.updatedAt = "刚刚（已撤销）";

      // Roll back entity versions created by this proposal
      for (const entity of state.entities) {
        const latest = entity.history[0];
        if (latest && latest.proposalId === proposal.id && entity.history.length > 1) {
          entity.history.shift();
          const restored = entity.history[0];
          if (restored) {
            entity.version = restored.version;
            entity.summary = restored.summary;
            entity.updatedAt = restored.changedAt;
          }
        }
      }

      return cloneSnapshot(state);
    },

    decidePreference(id, decision) {
      const pref = state.preferences.find((p) => p.id === id);
      if (!pref) {
        throw new R1Error("ARC_NOT_FOUND", `找不到偏好条目 ${id}`);
      }
      if (pref.status !== "candidate") {
        throw new R1Error("ARC_ILLEGAL_TRANSITION", "该偏好已处理，无需重复确认。");
      }
      pref.status = decision === "confirm" ? "confirmed" : "rejected";
      pref.decidedAt = "刚刚";
      // Intentionally NEVER modifies state.book or state.entities (physical separation from story truth)
      return cloneSnapshot(state);
    },

    resetMock() {
      state = buildInitialSnapshot();
      return cloneSnapshot(state);
    },
  };
}

import { StoryTruthSchema, type StoryTruth, type TruthOp } from "../truth.js";
import type { ChapterDraft, DraftClaims } from "../audit.js";
import type { StyleRules } from "../author-memory.js";
import type { SettingCitation } from "../citation.js";

/**
 * Consistency eval set: each case pairs a story truth with one draft and the
 * exact set of audit codes the deterministic layer must report. Cases with an
 * empty expectation guard against false positives.
 */
export interface ConsistencyCase {
  readonly id: string;
  readonly description: string;
  readonly truth: StoryTruth;
  readonly style: StyleRules;
  readonly draft: ChapterDraft;
  readonly expectedCodes: ReadonlyArray<string>;
}

export function sampleTruth(): StoryTruth {
  return StoryTruthSchema.parse({
    schemaVersion: 1, bookId: "ember-sect", revision: 2, lastCommittedChapter: 2,
    characters: {
      linjin: { id: "linjin", name: "林烬", traits: ["隐忍", "外门弟子"], knows: [], inventory: ["短剑"], version: 1 },
      suwan: { id: "suwan", name: "苏晚", traits: ["聪慧", "执事之女"], knows: ["royal_orphan"], inventory: ["玉佩"], version: 1 },
    },
    settings: {
      sect_rules: { id: "sect_rules", title: "青岚宗门规", body: "外门弟子不得擅入藏经阁，违者废去修为。", keywords: ["门规", "藏经阁"], version: 1 },
      ember_art: { id: "ember_art", title: "烬火诀", body: "以心火炼气，每运转一周天需静坐一夜。", keywords: ["烬火诀", "修炼"], version: 1 },
    },
    secrets: {
      royal_orphan: { id: "royal_orphan", description: "林烬是前朝皇族遗孤", keywords: ["皇族遗孤", "前朝血脉"], version: 1 },
    },
    hooks: {
      jade_origin: { id: "jade_origin", description: "苏晚玉佩的来历", plantedChapter: 1, dueByChapter: 3, status: "open", version: 1 },
    },
    timeline: [
      { id: "enter_sect", chapter: 1, day: 1, description: "林烬入外门", flashback: false, version: 1 },
      { id: "first_trial", chapter: 2, day: 3, description: "外门小比", flashback: false, version: 1 },
    ],
  });
}

const NO_STYLE: StyleRules = { bannedWords: [], notes: [] };

function draft(chapter: number, text: string, ops: TruthOp[] = [], claims: DraftClaims = {}, citations: SettingCitation[] = []): ChapterDraft {
  return { chapter, title: `测试章${chapter}`, text, ops, claims, citations };
}

export function consistencyCases(): ConsistencyCase[] {
  const truth = sampleTruth();
  const later = { ...truth, timeline: truth.timeline };
  const editedSetting: StoryTruth = { ...truth, settings: { ...truth.settings, sect_rules: { ...truth.settings.sect_rules!, body: "外门弟子可在月圆夜入藏经阁。", version: 2 } } };
  return [
    { id: "clean", description: "正常推进，无冲突", truth, style: NO_STYLE, expectedCodes: [],
      draft: draft(3, "林烬在后山练剑，短剑映着晨光。\n苏晚远远看着，没有说话。", [{ op: "timeline.add", event: { id: "dawn_practice", day: 4, description: "后山练剑", flashback: false } }]) },
    { id: "leak-text", description: "林烬说出自己尚不知道的身世", truth, style: NO_STYLE, expectedCodes: ["knowledge_leak"],
      draft: draft(3, "林烬冷冷道：“我是皇族遗孤，又如何？”") },
    { id: "leak-claim", description: "结构化声明：林烬知道秘密", truth, style: NO_STYLE, expectedCodes: ["knowledge_leak"],
      draft: draft(3, "林烬沉默片刻，目光落在苏晚身上。", [], { reveals: [{ characterId: "linjin", secretId: "royal_orphan", quote: "目光落在苏晚身上" }] }) },
    { id: "leak-learned", description: "同章内先得知再说出，不算泄漏", truth, style: NO_STYLE, expectedCodes: [],
      draft: draft(3, "苏晚把真相告诉了他。\n林烬低声道：“原来我是皇族遗孤。”", [{ op: "character.learn", characterId: "linjin", secretId: "royal_orphan" }]) },
    { id: "item-nowhere", description: "林烬凭空拿出玉佩", truth, style: NO_STYLE, expectedCodes: ["item_from_nowhere"],
      draft: draft(3, "林烬从怀中摸出一块玉佩。", [], { itemUses: [{ characterId: "linjin", item: "玉佩", quote: "摸出一块玉佩" }] }) },
    { id: "item-gained", description: "同章获得后使用", truth, style: NO_STYLE, expectedCodes: [],
      draft: draft(3, "苏晚把玉佩塞进林烬手里。林烬握紧了玉佩。", [{ op: "character.gain", characterId: "linjin", item: "玉佩" }], { itemUses: [{ characterId: "linjin", item: "玉佩" }] }) },
    { id: "timeline-regress", description: "新事件日期早于已发生事件且未标倒叙", truth: later, style: NO_STYLE, expectedCodes: ["timeline_regression"],
      draft: draft(3, "入门第二天，林烬第一次见到苏晚。", [{ op: "timeline.add", event: { id: "meet_suwan", day: 2, description: "林烬第一次见到苏晚", flashback: false } }]) },
    { id: "timeline-flashback", description: "标记为倒叙的早期事件", truth, style: NO_STYLE, expectedCodes: [],
      draft: draft(3, "（回忆）入门第二天，林烬第一次见到苏晚。", [{ op: "timeline.add", event: { id: "meet_suwan", day: 2, description: "林烬第一次见到苏晚", flashback: true } }]) },
    { id: "hook-forgotten", description: "第4章仍未回收第3章到期的伏笔", truth, style: NO_STYLE, expectedCodes: ["hook_forgotten"],
      draft: draft(4, "林烬继续修炼烬火诀。") },
    { id: "hook-resolved", description: "第4章回收伏笔", truth, style: NO_STYLE, expectedCodes: [],
      draft: draft(4, "苏晚终于说出玉佩来自母亲。", [{ op: "hook.resolve", hookId: "jade_origin" }]) },
    { id: "banned-word", description: "出现作者禁用词", truth, style: { bannedWords: ["不禁"], notes: [] }, expectedCodes: ["banned_word"],
      draft: draft(3, "林烬不禁握紧短剑。") },
    { id: "stale-citation", description: "引用的门规设定已被修改", truth: editedSetting, style: NO_STYLE, expectedCodes: ["stale_citation"],
      draft: draft(3, "林烬想起门规，止步于藏经阁外。", [], {}, [{ settingId: "sect_rules", version: 1, excerpt: "外门弟子不得擅入藏经阁" }]) },
    { id: "invalid-op", description: "失去一件从未持有的物品", truth, style: NO_STYLE, expectedCodes: ["invalid_truth_op"],
      draft: draft(3, "林烬丢了铜镜。", [{ op: "character.lose", characterId: "linjin", item: "铜镜" }]) },
  ];
}

import { readFileSync } from "node:fs";
import { z } from "zod";

const read = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8").trim();
export const FULL = read("chapter-full.md");
export const SCENE = read("chapter-scene.md");

export const TRUTH = `角色：linjin「林烬」持有 短剑、铜钥匙，不知道任何秘密；suwan「苏晚」持有 玉佩，知道秘密 royal_orphan
秘密：royal_orphan 林烬是前朝皇族遗孤
设定：sect_rules 外门弟子不得擅入藏经阁，违者废去修为；ember_art 烬火诀每运转一周天须静坐一夜
伏笔：（无未回收）
时间线：已写到第 5 天；本章是第 4 章，发生在第 6 天`;
const CHARACTERS = new Set(["linjin", "suwan"]), SECRETS = new Set(["royal_orphan"]);

const quote = z.string().min(4).describe("从正文逐字摘抄的连续原文，不改标点");
const id = z.string().regex(/^[a-z][a-z0-9_]*$/);
/** Deliberately as demanding as the planned extract step: a tagged union, ids, and verbatim evidence. */
export const Extraction = z.strictObject({
  ops: z.array(z.discriminatedUnion("op", [
    z.strictObject({ op: z.literal("character.new"), id, name: z.string().min(1), traits: z.array(z.string()), quote }),
    z.strictObject({ op: z.literal("character.learn"), characterId: id, secretId: id, quote }),
    z.strictObject({ op: z.literal("item.gain"), characterId: id, item: z.string().min(1), quote }),
    z.strictObject({ op: z.literal("item.lose"), characterId: id, item: z.string().min(1), quote }),
    z.strictObject({ op: z.literal("hook.plant"), id, description: z.string().min(1), dueByChapter: z.int().min(5).nullable(), quote }),
    z.strictObject({ op: z.literal("timeline.add"), id, day: z.int(), description: z.string().min(1), quote }),
  ])),
  itemUses: z.array(z.strictObject({ characterId: id, item: z.string().min(1), quote })),
  reveals: z.array(z.strictObject({ characterId: id, secretId: id, quote })).describe("角色在言行中表现出知道某个秘密"),
  summary: z.strictObject({ events: z.string().min(10), stateChanges: z.string() }),
});
export type Extraction = z.infer<typeof Extraction>;

export function checkExtraction(text: string) {
  const flat = (s: string) => s.replace(/\s+/g, "");
  const body = flat(text);
  return (v: Extraction): string[] => {
    const problems: string[] = [];
    const created = new Set(v.ops.flatMap((o) => (o.op === "character.new" ? [o.id] : [])));
    for (const entry of [...v.ops, ...v.itemUses, ...v.reveals]) {
      if (!body.includes(flat(entry.quote))) problems.push(`引用不在正文中：“${entry.quote.slice(0, 30)}”`);
      if ("characterId" in entry && !CHARACTERS.has(entry.characterId) && !created.has(entry.characterId)) problems.push(`未知角色 ${entry.characterId}`);
      if ("secretId" in entry && !SECRETS.has(entry.secretId)) problems.push(`未知秘密 ${entry.secretId}`);
    }
    return problems;
  };
}
export const EXTRACT_SYSTEM = `你从小说章节中抽取事实变更，只记正文明确写出的内容。已有实体用给定 id；新实体自拟英文小写 id。每条都要附正文逐字原文。\n【已知事实】\n${TRUTH}`;
/** Facts any correct extraction of SCENE must contain. */
export const sceneRecall = (v: Extraction) => ({
  newCharacter: v.ops.some((o) => o.op === "character.new" && o.name.includes("周彪")),
  swordUse: v.itemUses.some((u) => u.characterId === "linjin" && u.item.includes("短剑")),
});

export const Review = z.strictObject({
  findings: z.array(z.strictObject({ severity: z.enum(["blocker", "major", "minor"]), claim: z.string().min(1), quote })),
  summary: z.string(),
});
export type Review = z.infer<typeof Review>;
/** One planted error per dimension, so the parallel trial also shows whether reviewers look at the right thing. */
export const FLAWED = `${SCENE}\n\n周彪走远后回头冷笑：“前朝皇族的遗孤，也配在青岚宗装模作样！”\n\n林烬从袖中取出那枚玉佩，在掌心摩挲。这是第二日的傍晚，距他入宗不过一天。\n\n他不禁叹了口气，不禁又想起那夜，不禁握紧了拳。`;
export const DIMENSIONS = {
  persona: { ask: "人设：角色是否说出不知道的秘密、使用没有的物品。", hit: /遗孤|玉佩/ },
  hook: { ask: "伏笔：截止第 4 章的伏笔 bully_debt（周彪欠林烬三枚灵石，须在本章归还）是否回收。", hit: /灵石|bully_debt|周彪|归还|回收/ },
  timeline: { ask: "时间线：本章应发生在第 6 天，正文时间是否矛盾。", hit: /第二日|一天|第 ?[26] ?天/ },
  style: { ask: "文风：作者禁用词“不禁”，且反感重复句式。", hit: /不禁/ },
} as const;
export const reviewSystem = (ask: string) => `你是只读核验员，只负责一个维度，其他问题不要报。\n【维度】${ask}\n【已知事实】\n${TRUTH}\n每个问题附正文逐字原文；如果问题是“缺失”，引用最相关的一句。没有问题就返回空数组。`;
export const checkReview = (text: string) => (v: Review) => {
  const body = text.replace(/\s+/g, "");
  return v.findings.filter((f) => !body.includes(f.quote.replace(/\s+/g, ""))).map((f) => `引用不在正文中：“${f.quote.slice(0, 30)}”`);
};

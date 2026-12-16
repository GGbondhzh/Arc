import { z } from "zod";
import { Id, type Body, type Change, type Kind } from "../../shared/domain.ts";
import { keyOf, problemsWith, withNow, type EntityRow } from "../domain/changes.ts";

const quote = z.string().min(4).max(300).describe("从正文逐字摘抄的连续原文，能证明这条变化");
const s = (max: number) => z.string().trim().min(1).max(max);

/** What the model may report. It names things by id; versions and statuses are the host's business. */
export const Extraction = z.strictObject({
  ops: z.array(z.discriminatedUnion("op", [
    z.strictObject({ op: z.literal("character.new"), id: Id, name: s(80), traits: z.array(s(120)).max(8), notes: z.string().max(800), quote }),
    z.strictObject({ op: z.literal("character.update"), id: Id, addTraits: z.array(s(120)).max(4), now: s(600).describe("本章结束时的近况：处境、伤势、位置、关系变化。会整段替换上一次的近况，所以仍然有效的要写上；身世和背景由宿主保留，不用重复"), quote }),
    z.strictObject({ op: z.literal("knowledge.learn"), characterId: Id, secretId: Id, quote }),
    z.strictObject({ op: z.literal("secret.new"), id: Id, description: s(600), knownBy: z.array(Id), quote }),
    z.strictObject({ op: z.literal("item.new"), id: Id, name: s(80), holderId: Id.nullable(), quote }),
    z.strictObject({ op: z.literal("item.move"), id: Id, holderId: Id.nullable().describe("新的持有者；丢失或毁坏为 null"), quote }),
    z.strictObject({ op: z.literal("hook.plant"), id: Id, description: s(400), dueByChapter: z.int().nullable(), quote }),
    z.strictObject({ op: z.literal("hook.advance"), id: Id, note: s(300).describe("读者或角色因此多知道了什么"), quote }),
    z.strictObject({ op: z.literal("hook.resolve"), id: Id, note: s(300).describe("怎样回收的"), quote }),
    z.strictObject({ op: z.literal("event.add"), id: Id, day: z.int().describe("故事内第几天"), description: s(400), flashback: z.boolean(), quote }),
    z.strictObject({ op: z.literal("fact.set"), id: Id, subject: s(120), predicate: s(120), object: s(400), quote }),
    z.strictObject({ op: z.literal("fact.end"), id: Id, quote }),
  ])).max(60),
  /** Not changes: what the rules compare with the recorded facts. */
  uses: z.array(z.strictObject({ characterId: Id, itemId: Id, quote })).max(12).describe("角色在当前时间线里亲手使用或带着某件已登记物品"),
  reveals: z.array(z.strictObject({ characterId: Id, secretId: Id, quote })).max(12).describe("角色的言行明确表现出他知道某个已登记秘密的内容；只是怀疑、试探或提到相关人物不算"),
  summary: z.strictObject({ events: s(1200).describe("本章发生了什么，按先后写"), changes: z.string().max(800).describe("章末与章初相比，什么不一样了") }),
});
export type Extraction = z.infer<typeof Extraction>;

const flat = (t: string) => t.replace(/\s+/g, "");
export const quoted = (text: string, q: string) => flat(text).includes(flat(q));

/** Turn reported operations into versioned changes. problems go back to the model once, in plain language. */
export function toChanges(x: Extraction, chapter: number, text: string, state: { current: ReadonlyMap<string, EntityRow>; versions: ReadonlyMap<string, number> }): { changes: Change[]; problems: string[] } {
  const problems: string[] = [];
  const next = new Map<string, { kind: Kind; id: string; body: Body; quote?: string }>();
  const get = <K extends Kind>(kind: K, id: string) => (next.get(`${kind}/${id}`)?.body ?? state.current.get(`${kind}/${id}`)?.body) as Body<K> | undefined;
  const put = <K extends Kind>(kind: K, id: string, body: Body<K>, q?: string) => {
    const key = `${kind}/${id}`, earlier = next.get(key)?.quote ?? q;
    next.set(key, { kind, id, body, ...(earlier ? { quote: earlier } : {}) });
  };
  const fresh = (kind: Kind, id: string) => { const taken = get(kind, id) !== undefined; if (taken) problems.push(`${kind}/${id} 已经存在，请换 id 或改用更新操作`); return !taken; };
  const missing = (kind: Kind, id: string) => problems.push(`${kind}/${id} 不存在，只能使用清单里的 id`);
  const learn = (characterId: string, secretId: string, q: string) => {
    const known = [...state.current.values(), ...next.values()].some((e) => e.kind === "knowledge" && (e.body as Body<"knowledge">).characterId === characterId && (e.body as Body<"knowledge">).secretId === secretId);
    if (!known) put("knowledge", `${characterId}-${secretId}`.slice(0, 64), { characterId, secretId, sinceChapter: chapter }, q);
  };

  for (const o of x.ops) {
    if (!quoted(text, o.quote)) problems.push(`${o.op} 的引文在正文里找不到：“${o.quote.slice(0, 40)}”`);
    switch (o.op) {
      case "character.new": if (fresh("character", o.id)) put("character", o.id, { name: o.name, traits: o.traits, notes: o.notes }, o.quote); break;
      case "character.update": {
        const old = get("character", o.id);
        if (old) put("character", o.id, { ...old, traits: [...new Set([...old.traits, ...o.addTraits])].slice(-30), notes: withNow(old.notes, o.now) }, o.quote); else missing("character", o.id);
        break;
      }
      case "knowledge.learn": learn(o.characterId, o.secretId, o.quote); break;
      case "secret.new": if (fresh("secret", o.id)) { put("secret", o.id, { description: o.description }, o.quote); for (const id of new Set(o.knownBy)) learn(id, o.id, o.quote); } break;
      case "item.new": if (fresh("item", o.id)) put("item", o.id, { name: o.name, holderId: o.holderId }, o.quote); break;
      case "item.move": { const old = get("item", o.id); if (old) put("item", o.id, { ...old, holderId: o.holderId }, o.quote); else missing("item", o.id); break; }
      case "hook.plant":
        if (o.dueByChapter !== null && o.dueByChapter <= chapter) problems.push(`hook/${o.id} 的回收章必须晚于第 ${chapter} 章`);
        if (fresh("hook", o.id)) put("hook", o.id, { description: o.description, status: "open", plantedChapter: chapter, dueByChapter: o.dueByChapter, note: "" }, o.quote);
        break;
      case "hook.advance": case "hook.resolve": {
        const old = get("hook", o.id);
        if (!old) missing("hook", o.id);
        else if (old.status === "resolved" || old.status === "superseded") problems.push(`hook/${o.id} 已经结束，不能再变化`);
        else put("hook", o.id, { ...old, status: o.op === "hook.resolve" ? "resolved" : "progressing", note: `第 ${chapter} 章：${o.note}` }, o.quote);
        break;
      }
      case "event.add": if (fresh("event", o.id)) put("event", o.id, { day: o.day, chapter, description: o.description, flashback: o.flashback }, o.quote); break;
      case "fact.set": put("fact", o.id, { subject: o.subject, predicate: o.predicate, object: o.object, fromChapter: chapter, untilChapter: null }, o.quote); break;
      case "fact.end": { const old = get("fact", o.id); if (old) put("fact", o.id, { ...old, untilChapter: Math.max(chapter, old.fromChapter) }, o.quote); else missing("fact", o.id); break; }
    }
  }
  put("summary", `ch-${chapter}`, { chapter, events: x.summary.events, changes: x.summary.changes });

  // A report that repeats what is already recorded is harmless: drop it.
  const changes = [...next.values()].filter((e) => JSON.stringify(state.current.get(keyOf(e))?.body) !== JSON.stringify(e.body))
    .map((e) => ({ kind: e.kind, id: e.id, expectVersion: state.versions.get(keyOf(e)) ?? 0, body: e.body, ...(e.quote ? { quote: e.quote } : {}) }) as Change);
  return { changes, problems: [...new Set([...problems, ...problemsWith(state.current, state.versions, changes)])] };
}

/** Wrong declarations are sent back once; after that the rules just skip them. */
export function declarationProblems(x: Extraction, text: string, has: (key: string) => boolean): string[] {
  return [
    ...x.uses.flatMap((u) => [`character/${u.characterId}`, `item/${u.itemId}`].filter((k) => !has(k))).map((k) => `uses 里的 ${k} 不存在`),
    ...x.reveals.flatMap((u) => [`character/${u.characterId}`, `secret/${u.secretId}`].filter((k) => !has(k))).map((k) => `reveals 里的 ${k} 不存在`),
    ...[...x.uses, ...x.reveals].filter((u) => !quoted(text, u.quote)).map((u) => `引文在正文里找不到：“${u.quote.slice(0, 40)}”`),
  ];
}

/** Someone the text does not name in full may still be there under a title or a nickname, so say who each one is. */
const brief = (notes: string) => { const first = /^[^。！？\n]*/.exec(notes)![0].slice(0, 60); return first && `${first}（正文没有出现这个全名，可能用了称呼）`; };
/** The complete list of ids the model may refer to, so it does not invent a second name for the same thing. */
export function renderLedger(current: ReadonlyMap<string, EntityRow>, text: string): string {
  const rows = [...current.values()], of = <K extends Kind>(kind: K) => rows.filter((e) => e.kind === kind).map((e) => ({ id: e.id, body: e.body as Body<K> }));
  const knows = of("knowledge"), list = (title: string, lines: string[]) => `${title}：${lines.length ? `\n${lines.map((l) => `- ${l}`).join("\n")}` : "（无）"}`;
  const lastDay = Math.max(...of("event").filter((e) => !e.body.flashback).map((e) => e.body.day), 0);
  return [
    list("角色", of("character").map((c) => `${c.id}「${c.body.name}」${c.body.traits.join("、")}。${text.includes(c.body.name) ? c.body.notes : brief(c.body.notes)}`)),
    list("秘密", of("secret").map((x) => `${x.id}：${x.body.description}（知情：${knows.filter((k) => k.body.secretId === x.id).map((k) => k.body.characterId).join("、") || "无人"}）`)),
    list("物品", of("item").map((i) => `${i.id}「${i.body.name}」持有者：${i.body.holderId ?? "无"}`)),
    list("未结束的伏笔", of("hook").filter((h) => h.body.status !== "resolved" && h.body.status !== "superseded").map((h) => `${h.id}：${h.body.description}${h.body.dueByChapter ? `（第 ${h.body.dueByChapter} 章前回收）` : ""}`)),
    list("仍有效的事实", of("fact").filter((f) => f.body.untilChapter === null && [f.body.subject, f.body.object].some((w) => text.includes(w))).map((f) => `${f.id}：${f.body.subject} ${f.body.predicate} ${f.body.object}`)),
    `时间线：${lastDay ? `已写到第 ${lastDay} 天` : "还没有开始，本章第一天记为第 1 天"}`,
  ].join("\n");
}

/** Also used by the evaluation, so that what is measured is what runs. */
export const extractAsk = (pack: { text: string; hash: string }, o: { chapter: number; text: string; current: ReadonlyMap<string, EntityRow>; hooks: ReadonlyArray<{ id: string; action: string }> }) => ({
  system: `你负责把已写好的章节登记成结构化变化，用中文。只登记正文明确写出的事，不推测，不评价。\n\n${pack.text}`, skillHash: pack.hash, maxOutputTokens: 8000,
  prompt: `【本章】第 ${o.chapter} 章\n【已登记的清单】\n${renderLedger(o.current, o.text)}\n\n【本章原计划处理的伏笔】${o.hooks.map((h) => `${h.id}（${h.action}）`).join("、") || "无"}\n\n【正文】\n${o.text}\n\n请登记本章造成的变化。以下必须登记：\n1. 有名字或会再出现的新人物、新物品；物品易手、丢失、损坏。\n2. 角色得知某个秘密；出现新的秘密。\n3. 伏笔的推进和回收；本章新埋、之后必须交代的悬念。\n4. 至少一条时间线事件，写明故事内第几天。\n5. 人物处境的持久变化（受伤、位置、关系、身份）。\n已有的东西用清单里的 id，不要另起新 id。每条都附正文原文。没有发生的不要写。\n另外填写 uses 和 reveals，供宿主核对，没有就留空；在本章里才得知秘密的，既写 knowledge.learn，也可以写 reveals。`,
});

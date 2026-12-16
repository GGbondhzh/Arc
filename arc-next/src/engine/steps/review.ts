import { z } from "zod";
import { Dimension, type Body, type Change, type Issue, type Kind, type Review } from "../../shared/domain.ts";
import type { EntityRow } from "../domain/changes.ts";
import type { StepContext } from "../jobs/runner.ts";
import type { Skills } from "../skills/packs.ts";
import { quoted } from "./extraction.ts";

/**
 * Layer two of the review: four readers side by side, each with only the facts it needs and no say over the text.
 * Their findings are advice. A finding whose quote is not in the chapter is thrown away, and a reader that
 * fails leaves its dimension "unverified", which is never the same as passed.
 */
const Report = z.strictObject({
  checks: z.array(z.strictObject({
    fact: z.string().max(120).nullable().describe("所依据资料的编号，如 character/linjin；与具体资料无关时为 null"),
    verdict: z.enum(["ok", "problem"]), severity: z.enum(["should_fix", "note"]).describe("should_fix：客观矛盾或明显毛病；note：可改可不改"),
    note: z.string().trim().min(1).max(300).describe("一两句话：哪里有问题、为什么；ok 时写核对了什么"),
    quote: z.string().max(300).describe("从正文逐字摘抄的连续原文"),
  })).max(12),
});
type Check = z.infer<typeof Report>["checks"][number];
export interface Outcome { status: Review["status"]; reason: string | null; checks: Check[]; discarded: number }

const ASK: Record<Dimension, string> = {
  character: "只看人设：言行是否符合性格、动机和能力；是否表现出不该知道的事；物品是否在持有者手里；人名称呼是否前后一致；情绪变化有没有原因。",
  hook: "只看伏笔与悬念：本章对每条伏笔的推进或回收是否有具体事件支撑；有没有前后矛盾、凭空解决，或提前泄露还不该公开的内容；新埋的悬念是否清楚。没到期的伏笔没有推进不算问题。",
  timeline: "只看时间线与事实：天数、昼夜、先后顺序、路程、伤势和所处位置是否与已登记的事实一致；本章内部的时间是否自洽。",
  style: "只看文风：是否违反书规或作者偏好；视角是否滑动；有没有翻译腔、空泛总结、重复的句式和比喻、不像人说的对白。不评价情节。",
};

export interface ReviewInput { chapter: number; text: string; changes: readonly Change[]; current: ReadonlyMap<string, EntityRow>; preferences: string[] }

/** The slice of confirmed facts one reader gets, plus what this chapter is about to record. */
export function factSlice(dimension: Dimension, { chapter, text, changes, current }: ReviewInput): string[] {
  const rows = [...current.values()], of = <K extends Kind>(kind: K) => rows.filter((e) => e.kind === kind).map((e) => ({ id: e.id, body: e.body as Body<K> }));
  const name = new Map([...of("character").map((c) => [c.id, c.body.name] as const), ...changes.flatMap((c) => (c.kind === "character" && c.body ? [[c.id, c.body.name] as const] : []))]);
  const who = (id: string | null) => (id === null ? "无人" : name.get(id) ?? id);
  const now = (kinds: Kind[]) => changes.filter((c) => kinds.includes(c.kind) && c.body).map((c) => `本章登记 ${c.kind}/${c.id}：${c.kind === "knowledge" ? `${who(c.body!.characterId)}得知 secret/${c.body!.secretId}` : c.kind === "item" ? `「${c.body!.name}」现在属于${who(c.body!.holderId)}` : JSON.stringify(c.body)}`);
  switch (dimension) {
    case "character": {
      const present = of("character").filter((c) => text.includes(c.body.name)), ids = new Set(present.map((c) => c.id)), knows = of("knowledge");
      return [
        ...present.map((c) => `character/${c.id}：${c.body.name}，${c.body.traits.join("、")}。${c.body.notes}`),
        ...of("secret").map((s) => `secret/${s.id}：${s.body.description}（本章之前知情：${knows.filter((k) => k.body.secretId === s.id).map((k) => who(k.body.characterId)).join("、") || "无人"}）`),
        ...of("item").filter((i) => text.includes(i.body.name) || ids.has(i.body.holderId ?? "")).map((i) => `item/${i.id}：「${i.body.name}」本章之前属于${who(i.body.holderId)}`),
        ...now(["knowledge", "item"]),
      ];
    }
    case "hook": return [
      ...of("hook").filter((h) => h.body.status !== "resolved" && h.body.status !== "superseded").map((h) => `hook/${h.id}：${h.body.description}（${h.body.dueByChapter === null ? "没有期限" : `第 ${h.body.dueByChapter} 章前回收`}${h.body.note ? `；${h.body.note}` : ""}）`),
      ...now(["hook"]),
    ];
    case "timeline": return [
      ...of("event").sort((a, b) => a.body.day - b.body.day).slice(-25).map((e) => `event/${e.id}：第 ${e.body.day} 天${e.body.flashback ? "（回忆）" : ""} ${e.body.description}`),
      ...of("fact").filter((f) => f.body.untilChapter === null || f.body.untilChapter >= chapter).slice(-40).map((f) => `fact/${f.id}：${f.body.subject} ${f.body.predicate} ${f.body.object}`),
      ...of("summary").filter((s) => s.body.chapter >= chapter - 2).map((s) => `summary/${s.id}：第 ${s.body.chapter} 章 ${s.body.events}`),
      ...now(["event", "fact"]),
    ];
    case "style": return of("setting").filter((s) => s.id === "rules").map((s) => `setting/rules：${s.body.body}`);
  }
}

/** Also used by the evaluation. */
export function reviewAsk(skills: Skills, dimension: Dimension, input: ReviewInput) {
  const pack = skills.zh[dimension === "style" ? "reviewStyle" : "review"], facts = factSlice(dimension, input);
  return {
    facts, schema: Report, skillHash: pack.hash, maxOutputTokens: 4000,
    system: `你是长篇小说的核验员，用中文。${ASK[dimension]}其他方面由别人负责，不要评论。\n\n${pack.text}`,
    prompt: `【本章】第 ${input.chapter} 章\n【已确认的资料】\n${facts.map((f) => `- ${f}`).join("\n") || "（无）"}${dimension === "style" && input.preferences.length ? `\n\n【作者偏好】\n${input.preferences.map((l) => `- ${l}`).join("\n")}` : ""}\n\n【正文】\n${input.text}\n\n请核验这一章。\n- problem：只报有原文证据的问题，最多 6 条，宁缺毋滥；拿不准就不报。\n- ok：只写你逐条核对过、且本章确实涉及的关键资料，最多 4 条。\n- 每条都必须逐字摘抄正文原文作证据，摘不出来就不要写。\n- 资料里“本章登记”的内容是从这一章读出来的，不算矛盾。`,
  };
}
/** Findings without a quote from the chapter do not count. */
export function keepQuoted({ checks }: z.infer<typeof Report>, text: string, facts: readonly string[]): Outcome {
  const known = new Set(facts.map((f) => /^(?:本章登记 )?([a-z]+\/[\w-]+)/.exec(f)?.[1]));
  const kept = checks.filter((c) => c.quote.trim().length >= 4 && quoted(text, c.quote)).map((c) => ({ ...c, fact: c.fact !== null && known.has(c.fact) ? c.fact : null }));
  return { status: "checked", reason: null, checks: kept, discarded: checks.length - kept.length };
}

async function review(ctx: StepContext, dimension: Dimension, input: ReviewInput): Promise<Outcome> {
  const { facts, ...ask } = reviewAsk(ctx.skills, dimension, input);
  return ctx.submit<z.infer<typeof Report>, Outcome>(`review.${dimension}`, 0, {
    ...ask, check: () => [],
    finish: (report) => keepQuoted(report, input.text, facts),
    recover: (error) => ({ status: "unverified", reason: `${error.code}: ${error.message}`.slice(0, 300), checks: [], discarded: 0 }),
  });
}

/** Opposite verdicts on the same fact are a conflict for the author, with both sides' evidence. */
export function mergeReviews(outcomes: ReadonlyArray<readonly [Dimension, Outcome]>): { issues: Issue[]; reviews: Review[] } {
  const label: Record<Dimension, string> = { character: "人设", hook: "伏笔", timeline: "时间线", style: "文风" };
  const all = outcomes.flatMap(([dimension, o]) => o.checks.map((c) => ({ ...c, dimension })));
  const issues = all.filter((c) => c.verdict === "problem").map((c): Issue => {
    const other = c.fact === null ? undefined : all.find((o) => o.verdict === "ok" && o.fact === c.fact && o.dimension !== c.dimension);
    const base = { dimension: c.dimension, source: "model" as const, fact: c.fact, quote: c.quote };
    return other
      ? { ...base, level: "should_fix", code: "REVIEW_CONFLICT", message: `两路核验结论相反。${label[c.dimension]}认为有问题：${c.note}（“${c.quote}”）；${label[other.dimension]}认为没有问题：${other.note}（“${other.quote}”）` }
      : { ...base, level: c.severity, code: "REVIEW", message: c.note };
  });
  return { issues, reviews: outcomes.map(([dimension, o]) => ({ dimension, status: o.status, reason: o.reason, findings: issues.filter((i) => i.dimension === dimension).length, discarded: o.discarded })) };
}

export async function runReviews(ctx: StepContext, input: ReviewInput): Promise<{ issues: Issue[]; reviews: Review[] }> {
  // Wait for all four even when one must stop the job: the others are already paid for, and what they found is kept.
  const settled = await Promise.allSettled(Dimension.options.map(async (d) => [d, await review(ctx, d, input)] as const));
  const failed = settled.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  return mergeReviews(settled.map((r) => (r as PromiseFulfilledResult<readonly [Dimension, Outcome]>).value));
}

import type { Body, Change, Dimension, Issue, PreferenceRule } from "../../shared/domain.ts";
import { isOverdue, keyOf, type EntityRow } from "../domain/changes.ts";
import { quoted, type Extraction } from "./extraction.ts";
import type { ChapterPlan } from "./prompts.ts";

/** Layer one of the review (plan §2.7): rules that need no model, take milliseconds, and are the only ones that may block. */
export const countChars = (text: string) => text.replace(/\s/g, "").length;
const around = (text: string, at: number) => text.slice(Math.max(0, at - 12), at + 18).replace(/\s+/g, " ");
const issue = (dimension: Dimension, level: Issue["level"], code: string, message: string, quote: string | null = null, fact: string | null = null): Issue =>
  ({ level, code, message, quote, dimension, source: "rule", fact });

export const lengthRange = (target: number) => ({ low: Math.round(target * 0.8), high: Math.round(target * 1.2) });

/** Needs only the text, so it runs before extraction is paid for. */
export function textChecks(text: string, o: { targetChars: number; rules: readonly PreferenceRule[] }): Issue[] {
  const issues: Issue[] = [], chars = countChars(text), { low, high } = lengthRange(o.targetChars);
  const add = (code: string, message: string, quote: string | null = null) => issues.push(issue("style", "should_fix", code, message, quote));
  if (chars < low) add("TOO_SHORT", `正文 ${chars} 字，低于下限 ${low} 字，需要增加约 ${o.targetChars - chars} 字。补足缺少的行动、后果或反应，不要注水`);
  if (chars > high) add("TOO_LONG", `正文 ${chars} 字，超过上限 ${high} 字，需要删掉约 ${chars - o.targetChars} 字。删去重复的交代、心理描写和不影响情节的细节`);
  for (const rule of o.rules) {
    if (rule.type === "avoid_word") {
      const at = text.indexOf(rule.word);
      if (at >= 0) add("AVOID_WORD", `用了作者不要的词“${rule.word}”，共 ${text.split(rule.word).length - 1} 处`, around(text, at));
    } else if (rule.type === "max_sentence") {
      const long = text.split(/(?<=[。！？!?…])|\n/).map((x) => x.trim()).filter((x) => countChars(x) > rule.chars);
      if (long.length) add("LONG_SENTENCE", `${long.length} 句超过 ${rule.chars} 字`, long[0]!.slice(0, 120));
    }
  }
  const meta = /作为(一个)?(AI|人工智能|语言模型)|以下是(本章|正文|修改)|（本章完）|字数[:：]/.exec(text);
  if (meta) add("NOT_PROSE", "正文里混进了说明文字", around(text, meta.index));
  // English settings must not leak into Chinese prose. Short names and abbreviations are fine.
  const english = /[A-Za-z]+(?:[ ,.'’-]+[A-Za-z]+){3,}/.exec(text);
  if (english) add("ENGLISH_LEFT", "正文里夹着没有写成中文的英文", english[0].slice(0, 60));
  return issues;
}

/** One character apart and the same length: 赵横 and 赵恒. */
const nearly = (a: string, b: string) => a !== b && a.length === b.length && a.length > 1 && a[0] === b[0] && [...a].filter((c, i) => c !== b[i]).length === 1;

/** Compares what the chapter did with the confirmed facts. state is before the chapter, changes is what the chapter would add. */
export function stateChecks(text: string, o: { chapter: number; plan: ChapterPlan; extraction: Extraction; changes: readonly Change[]; current: ReadonlyMap<string, EntityRow> }): Issue[] {
  const issues: Issue[] = [], { current, chapter, extraction } = o;
  const after = new Map<string, Body>([...current].map(([k, e]) => [k, e.body]));
  for (const c of o.changes) if (c.body) after.set(keyOf(c), c.body);
  const body = <K extends "character" | "secret" | "item" | "hook">(kind: K, id: string) => after.get(`${kind}/${id}`) as Body<K> | undefined;
  const nameOf = (id: string) => body("character", id)?.name ?? id;

  // character
  const knows = new Set([...after].filter(([k]) => k.startsWith("knowledge/")).map(([, b]) => `${(b as Body<"knowledge">).characterId}/${(b as Body<"knowledge">).secretId}`));
  for (const r of extraction.reveals) {
    const secret = body("secret", r.secretId);
    if (!secret || !body("character", r.characterId) || !quoted(text, r.quote) || knows.has(`${r.characterId}/${r.secretId}`)) continue;
    issues.push(issue("character", "block", "SECRET_LEAK", `${nameOf(r.characterId)}还不知道“${secret.description}”，正文里却表现出知道，也没有写他是怎么得知的`, r.quote, `secret/${r.secretId}`));
  }
  for (const u of extraction.uses) {
    const before = current.get(`item/${u.itemId}`)?.body as Body<"item"> | undefined, now = body("item", u.itemId);
    if (!before || !now || !body("character", u.characterId) || !quoted(text, u.quote)) continue;
    if (before.holderId === null || before.holderId === u.characterId || now.holderId === u.characterId) continue; // shelves and floors are open to anyone
    issues.push(issue("character", "should_fix", "ITEM_NOT_HELD", `${nameOf(u.characterId)}用了「${now.name}」，但它在${nameOf(before.holderId)}手里，正文里也没写怎么到他手上`, u.quote, `item/${u.itemId}`));
  }
  const oldNames = [...current.values()].filter((e) => e.kind === "character").map((e) => (e.body as Body<"character">).name);
  for (const op of extraction.ops) {
    const old = op.op === "character.new" ? oldNames.find((n) => nearly(n, op.name) && !text.includes(n)) : undefined;
    if (old && op.op === "character.new") issues.push(issue("character", "should_fix", "NAME_DRIFT", `正文里没有“${old}”，却出现了只差一个字的“${op.name}”，可能写错了名字`, op.quote));
  }
  for (const id of new Set(o.plan.scenes.flatMap((x) => x.characterIds))) {
    const name = (current.get(`character/${id}`)?.body as Body<"character"> | undefined)?.name;
    if (name && !text.includes(name)) issues.push(issue("character", "note", "NAME_MISSING", `规划里有${name}，正文里没有出现这个名字，可能没写到，也可能换了称呼`, null, `character/${id}`));
  }

  // hook: the due chapter itself is a reminder, the one after it blocks (plan §4.6)
  for (const [key, b] of after) {
    if (!key.startsWith("hook/")) continue;
    const h = b as Body<"hook">, was = (current.get(key)?.body as Body<"hook"> | undefined)?.status;
    if (isOverdue(h, chapter)) issues.push(issue("hook", "block", "HOOK_OVERDUE", `伏笔“${h.description}”应在第 ${h.dueByChapter} 章前回收，到第 ${chapter} 章还没有。可以回收、改期限，或写明理由作废`, null, key));
    else if ((h.status === "open" || h.status === "progressing") && h.dueByChapter === chapter) issues.push(issue("hook", "note", "HOOK_DUE", `伏笔“${h.description}”本章到期，还没有回收；下一章起算逾期`, null, key));
    else if (h.status === "resolved" && was !== "resolved" && h.dueByChapter !== null && h.dueByChapter < chapter) issues.push(issue("hook", "note", "HOOK_LATE", `伏笔“${h.description}”已回收，但晚于原定的第 ${h.dueByChapter} 章`, null, key));
  }
  for (const h of o.plan.hooks) {
    const done = extraction.ops.some((x) => (x.op === "hook.resolve" || (x.op === "hook.advance" && h.action === "advance")) && x.id === h.id);
    if (!done && h.action !== "mention") issues.push(issue("hook", "note", "PLAN_HOOK", `规划要${h.action === "resolve" ? "回收" : "推进"}伏笔“${body("hook", h.id)?.description ?? h.id}”，但正文里没有登记到`, null, `hook/${h.id}`));
  }

  // timeline
  const lastDay = Math.max(...[...current.values()].filter((e) => e.kind === "event" && !(e.body as Body<"event">).flashback).map((e) => (e.body as Body<"event">).day));
  for (const op of extraction.ops) {
    if (op.op === "event.add" && !op.flashback && op.day < lastDay) issues.push(issue("timeline", "block", "DAY_BACKWARDS", `“${op.description}”发生在第 ${op.day} 天，但故事已经写到第 ${lastDay} 天，正文也没有写明是回忆`, op.quote, `event/${op.id}`));
  }
  return issues;
}
/** Blocking conflicts a revision of the text can repair. A late hook is the author's decision, not a wording problem. */
export const REPAIRABLE: ReadonlySet<string> = new Set(["SECRET_LEAK", "DAY_BACKWARDS", "NAME_DRIFT"]);

import type { Issue, PreferenceRule } from "../../shared/domain.ts";
import type { Extraction } from "./extraction.ts";
import type { ChapterPlan } from "./chapter.ts";

export const countChars = (text: string) => text.replace(/\s/g, "").length;
const around = (text: string, at: number) => text.slice(Math.max(0, at - 12), at + 18).replace(/\s+/g, " ");

/**
 * Cheap checks that need no model. R2 covers length, the author's own rules and the plan's hook promises;
 * the four-way review (character, hooks, timeline, style) is R3 and is not claimed here.
 */
export function basicChecks(text: string, o: { targetChars: number; rules: readonly PreferenceRule[]; plan: ChapterPlan; extraction: Extraction }): Issue[] {
  const issues: Issue[] = [];
  const add = (level: Issue["level"], code: string, message: string, quote: string | null = null) => issues.push({ level, code, message, quote });
  const chars = countChars(text), low = Math.round(o.targetChars * 0.75), high = Math.round(o.targetChars * 1.35);
  if (chars < low) add("should_fix", "TOO_SHORT", `正文 ${chars} 字，低于下限 ${low} 字，需要增加约 ${o.targetChars - chars} 字。补足缺少的行动、后果或反应，不要注水`);
  if (chars > high) add("should_fix", "TOO_LONG", `正文 ${chars} 字，超过上限 ${high} 字，需要删掉约 ${chars - o.targetChars} 字。删去重复的交代、心理描写和不影响情节的细节，必要时合并段落；改完的正文应在 ${o.targetChars} 字左右`);
  for (const rule of o.rules) {
    if (rule.type === "avoid_word") {
      const at = text.indexOf(rule.word);
      if (at >= 0) add("should_fix", "AVOID_WORD", `用了作者不要的词“${rule.word}”，共 ${text.split(rule.word).length - 1} 处`, around(text, at));
    } else if (rule.type === "max_sentence") {
      const long = text.split(/(?<=[。！？!?…])|\n/).map((x) => x.trim()).filter((x) => countChars(x) > rule.chars);
      if (long.length) add("should_fix", "LONG_SENTENCE", `${long.length} 句超过 ${rule.chars} 字`, long[0]!.slice(0, 120));
    }
  }
  const meta = /作为(一个)?(AI|人工智能|语言模型)|以下是(本章|正文|修改)|（本章完）|字数[:：]/.exec(text);
  if (meta) add("should_fix", "NOT_PROSE", "正文里混进了说明文字", around(text, meta.index));
  for (const h of o.plan.hooks) {
    const done = o.extraction.ops.some((x) => (x.op === "hook.resolve" || (x.op === "hook.advance" && h.action === "advance")) && x.id === h.id);
    if (!done && h.action !== "mention") add("note", "PLAN_HOOK", `规划要${h.action === "resolve" ? "回收" : "推进"}伏笔 ${h.id}，但正文里没有抽取到`);
  }
  return issues;
}

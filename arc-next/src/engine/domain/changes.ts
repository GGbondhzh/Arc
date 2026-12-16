import type { Body, Change, Kind } from "../../shared/domain.ts";

export interface EntityRow { kind: Kind; id: string; version: number; body: Body }
export const keyOf = (e: { kind: string; id: string }) => `${e.kind}/${e.id}`;

/** Resolved and superseded hooks are history; a mistake there is fixed with undo, not by rewriting. */
const HOOK_NEXT: Record<string, readonly string[]> = {
  open: ["open", "progressing", "deferred", "resolved", "superseded"],
  progressing: ["progressing", "deferred", "resolved", "superseded"],
  deferred: ["deferred", "open", "progressing", "resolved", "superseded"],
  resolved: ["resolved"], superseded: ["superseded"],
};

/**
 * Everything wrong with applying these changes to these facts, in plain language.
 * `versions` includes removed entities, so re-creating one still needs its last version.
 */
export function problemsWith(current: ReadonlyMap<string, EntityRow>, versions: ReadonlyMap<string, number>, changes: readonly Change[], options: { undo?: boolean } = {}): string[] {
  const problems: string[] = [];
  const after = new Map(current);
  const touched = new Set<string>();
  for (const c of changes) {
    const key = keyOf(c), before = current.get(key);
    if (touched.has(key)) { problems.push(`${key}：同一个提案里出现了两次`); continue; }
    touched.add(key);
    const version = versions.get(key) ?? 0;
    if (c.expectVersion !== version) problems.push(`${key}：提案基于版本 ${c.expectVersion}，现在是 ${version}`);
    if (c.body === null) {
      if (!before) problems.push(`${key}：不存在，无法删除`);
      after.delete(key);
      continue;
    }
    if (before && JSON.stringify(before.body) === JSON.stringify(c.body)) problems.push(`${key}：内容没有变化`);
    after.set(key, { kind: c.kind, id: c.id, version: version + 1, body: c.body });
    if (c.kind === "hook" && !options.undo) {
      const old = before?.body as Body<"hook"> | undefined, hook = c.body as Body<"hook">;
      if (old && !HOOK_NEXT[old.status]!.includes(hook.status)) problems.push(`${key}：伏笔不能从 ${old.status} 变为 ${hook.status}`);
      if ((hook.status === "deferred" || hook.status === "superseded") && !hook.note.trim()) problems.push(`${key}：延期或作废要写明理由`);
      if (hook.dueByChapter !== null && hook.dueByChapter < hook.plantedChapter) problems.push(`${key}：截止章早于埋设章`);
    }
    if (c.kind === "fact") {
      const fact = c.body as Body<"fact">;
      if (fact.untilChapter !== null && fact.untilChapter < fact.fromChapter) problems.push(`${key}：失效章早于生效章`);
    }
  }
  // References are checked on the result, so a removal that leaves others dangling is caught too.
  const has = (kind: Kind, id: string) => after.has(`${kind}/${id}`);
  for (const e of after.values()) {
    if (e.kind === "knowledge") {
      const b = e.body as Body<"knowledge">;
      if (!has("character", b.characterId)) problems.push(`${keyOf(e)}：角色 ${b.characterId} 不存在`);
      if (!has("secret", b.secretId)) problems.push(`${keyOf(e)}：秘密 ${b.secretId} 不存在`);
    } else if (e.kind === "item") {
      const { holderId } = e.body as Body<"item">;
      if (holderId !== null && !has("character", holderId)) problems.push(`${keyOf(e)}：持有者 ${holderId} 不存在`);
    }
  }
  return problems;
}

/**
 * The one definition of a late hook (plan §4.6): its chapter may still be the due chapter itself;
 * from the next chapter on it is overdue. A hook the author deferred without a new date is not.
 */
export const isOverdue = (hook: Body<"hook"> | undefined, chapter: number): boolean =>
  hook !== undefined && (hook.status === "open" || hook.status === "progressing") && hook.dueByChapter !== null && hook.dueByChapter < chapter;

/**
 * A character's notes are who they are, then how things stand now. Chapters replace only the second part:
 * in the R3 trial a model rewriting the whole note erased a character's past twice in three chapters.
 */
const NOW = "\n【近况】";
export const noteParts = (notes: string): [background: string, now: string] => { const at = notes.indexOf(NOW); return at < 0 ? [notes, ""] : [notes.slice(0, at), notes.slice(at + NOW.length)]; };
export const withNow = (notes: string, now: string): string => `${noteParts(notes)[0]}${NOW}${now}`;

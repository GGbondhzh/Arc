import type { Body } from "../../shared/domain.ts";
import type { Entity } from "../../shared/ipc.ts";
import type { Queries } from "../queries.ts";
import { noteParts } from "../domain/changes.ts";
import { sha256 } from "../store.ts";

/**
 * English-settings mode. Facts stay in Chinese, because the author reviews them. For prompts, their free
 * text is shown in English from a cache keyed by the Chinese text. Names and terms keep their Chinese
 * characters inside the English, and the host checks that they did: a romanised name comes back as a
 * different name (in the trial 赵横 became 赵恒).
 */
export interface Term { name: string; kind: string; id: string }

export function glossary(q: Queries, bookId: string): Term[] {
  const terms = q.facts(bookId).entities.flatMap((e): Term[] =>
    e.kind === "character" ? [{ name: e.body.name, kind: "character", id: e.id }] : e.kind === "item" ? [{ name: e.body.name, kind: "object", id: e.id }]
      : e.kind === "setting" && !/^(brief|rules|volume-\d+)$/.test(e.id) ? [{ name: e.body.title, kind: "setting", id: e.id }] : []);
  const seen = new Set<string>();
  return terms.filter((t) => t.name.length > 1 && !seen.has(t.name) && !!seen.add(t.name));
}

const leaves = (e: Entity): string[] => {
  switch (e.kind) {
    case "character": return [e.body.traits.join("、"), ...noteParts(e.body.notes)]; // apart, so an unchanged background is not translated again
    case "setting": return [e.body.body];
    case "secret": return [e.body.description];
    case "hook": return e.body.status === "resolved" || e.body.status === "superseded" ? [] : [e.body.description, e.body.note];
    case "event": return [e.body.description];
    case "fact": return e.body.untilChapter === null ? [factText(e.body)] : [];
    case "summary": return [e.body.events, e.body.changes];
    default: return []; // knowledge and items are only names and ids
  }
};
export const factText = (f: Body<"fact">) => `${f.subject} ${f.predicate} ${f.object}`;

/** Chinese texts that have no English yet, oldest entity first, so batches are the same after a restart. */
export function missingTexts(q: Queries, bookId: string): string[] {
  const all = q.facts(bookId).entities.flatMap(leaves).filter((t) => t.trim().length > 0);
  return [...new Set(all)].filter((t) => q.localization(sha256(t)) === undefined);
}
export function firstBatch(texts: readonly string[], maxChars = 4000): string[] {
  const batch: string[] = [];
  let size = 0;
  for (const t of texts) { if (batch.length && size + t.length > maxChars) break; batch.push(t); size += t.length; }
  return batch;
}
/** Names that stand in the Chinese but not, character for character, in the English. */
export const lostNames = (zh: string, en: string, terms: readonly Term[]) => terms.filter((t) => zh.includes(t.name) && !en.includes(t.name)).map((t) => t.name);

export const renderGlossary = (terms: readonly Term[]) => terms.map((t) => `${t.name} — ${t.kind} (${t.id})`).join("\n");

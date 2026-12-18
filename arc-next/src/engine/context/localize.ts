import type { Body } from "../../shared/domain.ts";
import type { Entity } from "../../shared/ipc.ts";
import type { Queries } from "../queries.ts";
import { noteParts } from "../domain/changes.ts";
import { sha256 } from "../store.ts";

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
    case "character": return [e.body.traits.join("、"), ...noteParts(e.body.notes)];
    case "setting": return [e.body.body];
    case "secret": return [e.body.description];
    case "hook": return e.body.status === "resolved" || e.body.status === "superseded" ? [] : [e.body.description, e.body.note];
    case "event": return [e.body.description];
    case "fact": return e.body.untilChapter === null ? [factText(e.body)] : [];
    case "summary": return [e.body.events, e.body.changes];
    default: return [];
  }
};
export const factText = (f: Body<"fact">) => `${f.subject} ${f.predicate} ${f.object}`;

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
export const lostNames = (zh: string, en: string, terms: readonly Term[]) => terms.filter((t) => zh.includes(t.name) && !en.includes(t.name)).map((t) => t.name);

export const renderGlossary = (terms: readonly Term[]) => terms.map((t) => `${t.name} — ${t.kind} (${t.id})`).join("\n");

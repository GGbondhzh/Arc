import type { DatabaseSync } from "node:sqlite";
import type { Body, Kind, PreferenceRule, ProposalContent, ProposalStatus } from "../shared/domain.ts";
import type { Entity, Output } from "../shared/ipc.ts";
import { keyOf, type EntityRow } from "./domain/changes.ts";
import { ArcError } from "./errors.ts";

export interface ProposalRow {
  seq: number; id: string; book_id: string; kind: "change" | "undo"; source: "author" | "model"; undoes: string | null;
  base_revision: number; status: ProposalStatus; content: string; content_hash: string; reason: string | null; created_at: string; decided_at: string | null;
}
export interface ChapterRow { number: number; rev: number; origin: "proposal" | "author" | "undo"; commit_id: number | null; title: string; text: string | null; created_at: string }
interface PreferenceRow { id: number; rule: string; status: "candidate" | "confirmed" | "rejected" | "superseded"; source: "author" | "edits" | "model"; evidence: string; supersedes: number | null; created_at: string }

const chapterInfo = (c: ChapterRow) => ({ number: c.number, rev: c.rev, origin: c.origin, title: c.title, createdAt: c.created_at });
export const chapterOut = (c: ChapterRow) => ({ ...chapterInfo(c), text: c.text });
export const preferenceOut = (p: PreferenceRow): Output<"preferences.list">[number] => ({ id: p.id, rule: JSON.parse(p.rule) as PreferenceRule, status: p.status, source: p.source, evidence: p.evidence, supersedes: p.supersedes, createdAt: p.created_at });
export const contentOf = (p: ProposalRow) => JSON.parse(p.content) as ProposalContent;

/** Read side. Works on either connection; model steps get one built on the read-only connection. */
export class Queries {
  protected readonly db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }
  protected one<T>(sql: string, ...args: Array<string | number>): T | undefined { return this.db.prepare(sql).get(...args) as T | undefined; }
  protected all<T>(sql: string, ...args: Array<string | number>): T[] { return this.db.prepare(sql).all(...args) as T[]; }

  head(bookId: string): number { return this.one<{ n: number }>("SELECT COALESCE(MAX(revision),0) n FROM commits WHERE book_id=?", bookId)!.n; }
  requireBook(bookId: string): void { if (!this.one("SELECT 1 FROM books WHERE id=?", bookId)) throw new ArcError("NOT_FOUND", "没有这本书"); }

  books(): Output<"books.list"> {
    return this.all(`SELECT b.id, b.title, b.created_at createdAt,
      (SELECT COALESCE(MAX(revision),0) FROM commits WHERE book_id=b.id) revision,
      (SELECT count(*) FROM current_chapters WHERE book_id=b.id) chapters,
      (SELECT count(*) FROM proposals WHERE book_id=b.id AND status='awaiting_author') openProposals
      FROM books b ORDER BY b.created_at, b.rowid`);
  }

  facts(bookId: string, revision?: number): Output<"facts.list"> {
    this.requireBook(bookId);
    const head = this.head(bookId), at = revision ?? head;
    if (at > head) throw new ArcError("NOT_FOUND", `还没有第 ${at} 次提交`);
    const rows = this.all<{ kind: Kind; id: string; version: number; revision: number; body: string }>(`
      SELECT kind, id, version, revision, body FROM (
        SELECT e.kind, e.entity_id id, e.version, c.revision, e.body, MAX(e.version) OVER (PARTITION BY e.kind, e.entity_id) latest
        FROM entity_versions e JOIN commits c ON c.id = e.commit_id WHERE e.book_id = ? AND c.revision <= ?)
      WHERE version = latest AND body <> 'null' ORDER BY kind, id`, bookId, at);
    return { revision: at, entities: rows.map((r) => ({ ...r, body: JSON.parse(r.body) }) as Entity) };
  }

  factHistory(bookId: string, kind: Kind, id: string): Output<"facts.history"> {
    const rows = this.all<{ version: number; revision: number; body: string; createdAt: string }>(`
      SELECT e.version, c.revision, e.body, c.created_at createdAt FROM entity_versions e JOIN commits c ON c.id=e.commit_id
      WHERE e.book_id=? AND e.kind=? AND e.entity_id=? ORDER BY e.version DESC`, bookId, kind, id);
    return rows.map((r) => ({ ...r, body: JSON.parse(r.body) as unknown }));
  }

  entityMap(bookId: string): { current: Map<string, EntityRow>; versions: Map<string, number> } {
    const rows = this.all<{ kind: Kind; id: string; version: number; body: string }>(`
      SELECT kind, entity_id id, MAX(version) version, body FROM entity_versions WHERE book_id=? GROUP BY kind, entity_id`, bookId);
    return {
      current: new Map(rows.filter((r) => r.body !== "null").map((r) => [keyOf(r), { ...r, body: JSON.parse(r.body) as Body }])),
      versions: new Map(rows.map((r) => [keyOf(r), r.version])),
    };
  }

  proposal(id: string): ProposalRow {
    const row = this.one<ProposalRow>("SELECT * FROM proposals WHERE id=?", id);
    if (!row) throw new ArcError("NOT_FOUND", "没有这个提案");
    return row;
  }
  summary(p: ProposalRow): Output<"proposals.list">[number] {
    const c = contentOf(p);
    return { id: p.id, bookId: p.book_id, kind: p.kind, source: p.source, status: p.status, title: c.title, baseRevision: p.base_revision, changes: c.changes.length, chapter: c.chapter?.number ?? null, createdAt: p.created_at, decidedAt: p.decided_at, reason: p.reason };
  }
  proposals(bookId: string): Output<"proposals.list"> {
    this.requireBook(bookId);
    return this.all<ProposalRow>("SELECT * FROM proposals WHERE book_id=? ORDER BY seq DESC", bookId).map((p) => this.summary(p));
  }
  proposalDetail(id: string): Output<"proposals.get"> {
    const p = this.proposal(id), content = contentOf(p);
    // Compare with the version the proposer saw, so the diff stays true after the commit.
    const before = (kind: string, entity: string, version: number) => {
      const row = this.one<{ body: string }>("SELECT body FROM entity_versions WHERE book_id=? AND kind=? AND entity_id=? AND version=?", p.book_id, kind, entity, version);
      return row ? JSON.parse(row.body) as unknown : null;
    };
    const chapter = content.chapter && this.one<{ text: string | null }>("SELECT text FROM chapter_revisions WHERE book_id=? AND number=? AND rev=?", p.book_id, content.chapter.number, content.chapter.baseRev);
    return {
      summary: this.summary(p), contentHash: p.content_hash, content,
      diff: content.changes.map((c) => ({ kind: c.kind, id: c.id, before: before(c.kind, c.id, c.expectVersion), after: c.body, quote: c.quote ?? null })),
      chapterBefore: chapter?.text ?? null,
    };
  }

  /** Undo works like a stack: only the newest commit that is neither an undo nor already reverted. */
  undoable(bookId: string): number | undefined {
    return this.one<{ n: number | null }>("SELECT MAX(c.revision) n FROM commits c JOIN proposals p ON p.id=c.proposal_id WHERE c.book_id=? AND p.kind='change' AND p.status='committed'", bookId)?.n ?? undefined;
  }
  commits(bookId: string): Output<"commits.list"> {
    this.requireBook(bookId);
    const undoable = this.undoable(bookId);
    return this.all<{ revision: number; proposalId: string; kind: "change" | "undo"; title: string; createdAt: string; status: ProposalStatus }>(`
      SELECT c.revision, p.id proposalId, p.kind, json_extract(p.content,'$.title') title, c.created_at createdAt, p.status
      FROM commits c JOIN proposals p ON p.id=c.proposal_id WHERE c.book_id=? ORDER BY c.revision DESC`, bookId).map((c) => ({ ...c, undoable: c.revision === undoable }));
  }

  /** Latest revision, including a removed chapter (text null). */
  chapterRow(bookId: string, number: number): ChapterRow | undefined {
    return this.one("SELECT * FROM chapter_revisions WHERE book_id=? AND number=? ORDER BY rev DESC LIMIT 1", bookId, number);
  }
  chapters(bookId: string): Output<"chapters.list"> {
    this.requireBook(bookId);
    return this.all<ChapterRow>("SELECT * FROM current_chapters WHERE book_id=? ORDER BY number", bookId).map((c) => ({ ...chapterInfo(c), chars: c.text!.replace(/\s/g, "").length }));
  }
  chapter(bookId: string, number: number): Output<"chapters.get"> {
    const current = this.chapterRow(bookId, number);
    if (!current || current.text === null) throw new ArcError("NOT_FOUND", "没有这一章");
    return { current: chapterOut(current), history: this.all<ChapterRow>("SELECT * FROM chapter_revisions WHERE book_id=? AND number=? ORDER BY rev DESC", bookId, number).map(chapterInfo) };
  }

  preferences(): Output<"preferences.list"> { return this.all<PreferenceRow>("SELECT * FROM preferences ORDER BY id DESC").map(preferenceOut); }
  /** Only confirmed rules reach a prompt, newest first, inside their own budget so they cannot crowd out facts. */
  promptPreferences(budgetChars: number): { lines: string[]; omitted: number } {
    const lines: string[] = [];
    let used = 0, omitted = 0;
    for (const { rule } of this.preferences().filter((p) => p.status === "confirmed")) {
      const line = rule.type === "avoid_word" ? `不要使用“${rule.word}”` : rule.type === "max_sentence" ? `单句不超过 ${rule.chars} 字` : `${rule.topic}：${rule.instruction}`;
      if (used + line.length > budgetChars) omitted++;
      else { lines.push(line); used += line.length; }
    }
    return { lines, omitted };
  }
}

import type { DatabaseSync } from "node:sqlite";
import type { Change, ProposalContent } from "../../src/shared/domain.ts";
import type { Store } from "../../src/engine/store.ts";

export const character = (id: string, name: string, expectVersion = 0, traits: string[] = []): Change => ({ kind: "character", id, expectVersion, body: { name, traits, notes: "" } });
export const item = (id: string, holderId: string | null, expectVersion = 0): Change => ({ kind: "item", id, expectVersion, body: { name: id, holderId } });
export const secret = (id: string): Change => ({ kind: "secret", id, expectVersion: 0, body: { description: id } });
export const chapter = (number: number, text: string, baseRev = 0) => ({ number, title: `第${number}章`, text, baseRev });
export const content = (changes: Change[], ch: ProposalContent["chapter"] = null, title = "提案"): ProposalContent => ({ title, changes, chapter: ch });

export function commit(store: Store, bookId: string, c: ProposalContent): number {
  const { id } = store.createProposal(bookId, c, "author");
  return store.confirm(id, store.proposalDetail(id).contentHash).revision;
}

/** Everything that matters, without random ids and timestamps, so two databases can be compared. */
export function digest(db: DatabaseSync): string {
  const q = (sql: string) => db.prepare(sql).all();
  return JSON.stringify({
    books: q("SELECT title FROM books ORDER BY rowid"),
    proposals: q("SELECT seq, kind, source, base_revision, status, content, reason, confirmed_by FROM proposals ORDER BY seq"),
    commits: q("SELECT id, revision, (SELECT seq FROM proposals WHERE id=proposal_id) p FROM commits ORDER BY id"),
    facts: q("SELECT kind, entity_id, version, commit_id, body FROM entity_versions ORDER BY kind, entity_id, version"),
    chapters: q("SELECT number, rev, origin, commit_id, title, text FROM chapter_revisions ORDER BY number, rev"),
    preferences: q("SELECT id, topic, rule, status, source, supersedes, confirmed_by FROM preferences ORDER BY id"),
  });
}

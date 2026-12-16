import type { DatabaseSync } from "node:sqlite";
import type { ProposalContent } from "../shared/domain.ts";
import { sha256 } from "./store.ts";

/**
 * Independent re-check of the whole database, run at startup and by the crash tests.
 * It rebuilds every fact from the confirmed proposals and compares, rather than trusting Store.
 */
export function findInconsistencies(db: DatabaseSync): string[] {
  const problems: string[] = [];
  const all = <T>(sql: string) => db.prepare(sql).all() as T[];
  for (const row of all<{ integrity_check: string }>("PRAGMA integrity_check")) if (row.integrity_check !== "ok") problems.push(`数据库损坏：${row.integrity_check}`);
  for (const row of all<{ table: string }>("PRAGMA foreign_key_check")) problems.push(`引用断裂：${row.table}`);

  type P = { id: string; kind: string; status: string; content: string; content_hash: string; confirmed_by: string | null; confirmed_hash: string | null; undoes: string | null };
  const proposals = new Map(all<P>("SELECT id, kind, status, content, content_hash, confirmed_by, confirmed_hash, undoes FROM proposals").map((p) => [p.id, p]));
  const commits = all<{ id: number; book_id: string; revision: number; proposal_id: string }>("SELECT id, book_id, revision, proposal_id FROM commits ORDER BY book_id, revision");
  const committed = new Set(commits.map((c) => c.proposal_id));
  const undone = new Set([...proposals.values()].flatMap((p) => (p.undoes && committed.has(p.id) ? [p.undoes] : [])));
  for (const p of proposals.values()) {
    if (sha256(p.content) !== p.content_hash) problems.push(`提案 ${p.id} 的内容与哈希不符`);
    const done = p.status === "committed" || p.status === "reverted";
    if (done !== committed.has(p.id)) problems.push(`提案 ${p.id} 状态是 ${p.status}，但${committed.has(p.id) ? "已有" : "没有"}提交记录`);
    if (done && (p.confirmed_by !== "author" || p.confirmed_hash !== p.content_hash)) problems.push(`提案 ${p.id} 落盘了，但没有有效的作者确认`);
    if ((p.status === "reverted") !== undone.has(p.id)) problems.push(`提案 ${p.id} 的撤销记录不完整`);
    if (p.status === "draft" || p.status === "verified" || p.status === "confirmed") problems.push(`提案 ${p.id} 停在中间状态 ${p.status}`);
  }
  for (const r of all<{ id: string }>(`SELECT id FROM proposals p WHERE status='awaiting_author'
    AND base_revision <> (SELECT COALESCE(MAX(revision),0) FROM commits WHERE book_id=p.book_id)`)) problems.push(`提案 ${r.id} 已经过期，却仍在等待确认`);

  // Replay: what the confirmed proposals say should exist.
  const facts = new Map<string, string>(), chapters = new Map<string, string>();
  let book = "", revision = 0;
  for (const c of commits) {
    if (c.book_id !== book) { book = c.book_id; revision = 0; }
    if (c.revision !== ++revision) problems.push(`书 ${book} 的修订号不连续：${c.revision}`);
    const proposal = proposals.get(c.proposal_id);
    if (!proposal) continue;
    const content = JSON.parse(proposal.content) as ProposalContent;
    for (const ch of content.changes) facts.set(`${book}|${ch.kind}|${ch.id}|${ch.expectVersion + 1}`, `${c.id}|${JSON.stringify(ch.body)}`);
    if (content.chapter) chapters.set(`${book}|${content.chapter.number}|${content.chapter.baseRev + 1}`, `${c.id}|${content.chapter.title}|${content.chapter.text}`);
  }
  const compare = (label: string, expected: Map<string, string>, actual: Map<string, string>) => {
    for (const [key, value] of expected) if (actual.get(key) !== value) problems.push(`${label} ${key} ${actual.has(key) ? "内容与提案不符" : "缺失"}`);
    for (const key of actual.keys()) if (!expected.has(key)) problems.push(`${label} ${key} 没有对应的提案`);
  };
  compare("事实", facts, new Map(all<{ k: string; v: string }>("SELECT book_id||'|'||kind||'|'||entity_id||'|'||version k, commit_id||'|'||body v FROM entity_versions").map((r) => [r.k, r.v])));
  const revs = all<{ book_id: string; number: number; rev: number; commit_id: number | null; title: string; text: string | null }>("SELECT * FROM chapter_revisions ORDER BY book_id, number, rev");
  compare("章节", chapters, new Map(revs.filter((r) => r.commit_id !== null).map((r) => [`${r.book_id}|${r.number}|${r.rev}`, `${r.commit_id}|${r.title}|${r.text}`])));

  const gaps = (label: string, sql: string) => { for (const r of all<{ k: string }>(sql)) problems.push(`${label} ${r.k} 版本不连续`); };
  gaps("事实", "SELECT book_id||'|'||kind||'|'||entity_id k FROM entity_versions GROUP BY 1 HAVING MAX(version) <> COUNT(*) OR MIN(version) <> 1");
  gaps("章节", "SELECT book_id||'|'||number k FROM chapter_revisions GROUP BY 1 HAVING MAX(rev) <> COUNT(*) OR MIN(rev) <> 1");
  for (const j of all<{ id: string }>("SELECT j.id FROM jobs j WHERE j.status='ready' AND NOT EXISTS (SELECT 1 FROM proposal_evidence e WHERE e.proposal_id=j.proposal_id AND e.job_id=j.id)")) problems.push(`任务 ${j.id} 显示已完成，但提案缺少依据记录`);
  for (const p of all<{ proposal_id: string }>("SELECT proposal_id FROM proposal_evidence e WHERE NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id=e.job_id AND j.status='ready')")) problems.push(`提案 ${p.proposal_id} 有依据记录，但任务没有完成`);
  return problems;
}

import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { ProposalContent, type Body, type Change, type ChapterDraft, type PreferenceRule, type Settings } from "../shared/domain.ts";
import type { ChangeEvent, Output } from "../shared/ipc.ts";
import { tx } from "./db/open.ts";
import { isOverdue, problemsWith } from "./domain/changes.ts";
import { removedWords } from "./domain/edit-habits.ts";
import { ArcError } from "./errors.ts";
import { chapterOut, contentOf, preferenceOut, Queries, referenceOut, type ProposalRow } from "./queries.ts";

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const topicOf = (r: PreferenceRule) => (r.type === "avoid_word" ? `avoid_word:${r.word}` : r.type === "style" ? `style:${r.topic}` : r.type);

/**
 * Write side. Each public method is exactly one transaction, so a crash at any point leaves
 * either the state before it or the state after it. Callers may repeat confirm and undo safely.
 */
export class Store extends Queries {
  private readonly beforeCommit: () => void;
  private readonly emit: (event: ChangeEvent) => void;
  constructor(db: DatabaseSync, options: { beforeCommit?: () => void; emit?: (event: ChangeEvent) => void } = {}) {
    super(db);
    this.beforeCommit = options.beforeCommit ?? (() => {});
    this.emit = options.emit ?? (() => {});
  }
  private run(sql: string, ...args: Array<string | number | null>) { return this.db.prepare(sql).run(...args); }
  private changed(bookId: string, ...topics: Array<ChangeEvent["topic"]>) { for (const topic of [...topics, "books"] as const) this.emit({ topic, bookId }); }

  createBook(title: string): Output<"books.create"> {
    const id = `b-${randomUUID()}`;
    tx(this.db, () => this.run("INSERT INTO books (id,title) VALUES (?,?)", id, title));
    this.emit({ topic: "books", bookId: id });
    return this.books().find((b) => b.id === id)!;
  }

  // ── proposals ──────────────────────────────────────────────────────────────

  createProposal(bookId: string, input: ProposalContent, source: "author" | "model", also?: (proposalId: string) => void): Output<"proposals.create"> {
    const content = ProposalContent.parse(input);
    if (content.chapter?.text === null) throw new ArcError("INVALID", "提案不能删除章节", { problems: ["chapter.text 不能为空"] });
    const id = tx(this.db, () => {
      this.requireBook(bookId);
      const problems = this.problems(bookId, content);
      if (problems.length) throw new ArcError("INVALID", problems[0]!, { problems });
      const id = this.insertProposal(bookId, content, source, null);
      also?.(id);
      return id;
    });
    this.changed(bookId, "proposals");
    return this.summary(this.proposal(id));
  }

  private problems(bookId: string, content: ProposalContent, undo = false): string[] {
    if (content.changes.length === 0 && !content.chapter) return ["提案没有任何内容"];
    const { current, versions } = this.entityMap(bookId);
    const problems = problemsWith(current, versions, content.changes, { undo });
    if (content.chapter) {
      const row = this.chapterRow(bookId, content.chapter.number);
      if ((row?.rev ?? 0) !== content.chapter.baseRev) problems.push(`第 ${content.chapter.number} 章：提案基于第 ${content.chapter.baseRev} 版，现在是第 ${row?.rev ?? 0} 版`);
      const last = this.one<{ n: number | null }>("SELECT MAX(number) n FROM current_chapters WHERE book_id=?", bookId)?.n ?? 0;
      if (!undo && content.chapter.number > last + 1) problems.push(`第 ${content.chapter.number} 章：前面还缺第 ${last + 1} 章`);
    }
    return problems;
  }

  private insertProposal(bookId: string, content: ProposalContent, source: "author" | "model", undoes: string | null): string {
    const id = `p-${randomUUID()}`, json = JSON.stringify(content);
    this.run("INSERT INTO proposals (id,book_id,kind,source,undoes,base_revision,status,content,content_hash) VALUES (?,?,?,?,?,?,'draft',?,?)",
      id, bookId, undoes ? "undo" : "change", source, undoes, this.head(bookId), json, sha256(json));
    this.run("UPDATE proposals SET status='verified' WHERE id=?", id);
    this.run("UPDATE proposals SET status='awaiting_author' WHERE id=?", id);
    return id;
  }

  reject(id: string, reason: string): Output<"proposals.reject"> {
    const p = tx(this.db, () => {
      const row = this.proposal(id);
      if (row.status !== "rejected") {
        if (row.status !== "awaiting_author") throw new ArcError("NOT_AWAITING", "这个提案不在等你处理", { status: row.status });
        this.run("UPDATE proposals SET status='rejected', reason=?, decided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", reason, id);
      }
      return this.proposal(id);
    });
    this.changed(p.book_id, "proposals");
    return this.summary(p);
  }

  refresh(id: string): Output<"proposals.refresh"> {
    const old = this.proposal(id);
    if (old.status !== "stale") throw new ArcError("NOT_AWAITING", "只有过期的提案需要刷新", { status: old.status });
    const chapter = contentOf(old).chapter?.number ?? 0, { current } = this.entityMap(old.book_id);
    // The author may have deferred an overdue hook in between; then it no longer blocks.
    const issues = (this.proposalDetail(id).evidence?.issues ?? []).filter((i) => i.code !== "HOOK_OVERDUE" || isOverdue(current.get(i.fact ?? "")?.body as Body<"hook"> | undefined, chapter));
    try {
      // Same evidence, so sources that changed meanwhile still show up as stale.
      return this.createProposal(old.book_id, contentOf(old), old.source, (id) => {
        this.run("INSERT INTO proposal_evidence (proposal_id,job_id,citations,issues,gaps,reviews) SELECT ?, job_id, citations, ?, gaps, reviews FROM proposal_evidence WHERE proposal_id=?", id, JSON.stringify(issues), old.id);
        this.run("UPDATE jobs SET proposal_id=? WHERE proposal_id=?", id, old.id);
      });
    }
    catch (error) {
      if (error instanceof ArcError && error.code === "INVALID") throw new ArcError("CONFLICT", "提案涉及的内容已经变了，需要重新提", error.details);
      throw error;
    }
  }

  // ── trusted facts ──────────────────────────────────────────────────────────

  confirm(id: string, contentHash: string, { acknowledgeStale = false, overrideReason }: { acknowledgeStale?: boolean | undefined; overrideReason?: string | undefined } = {}): Output<"proposals.confirm"> {
    const ready = this.proposal(id);
    if (ready.status === "awaiting_author" && ready.content_hash === contentHash) this.beforeCommit();
    const { p, ...result } = tx(this.db, () => {
      const p = this.proposal(id);
      if (p.content_hash !== contentHash) throw new ArcError("HASH_MISMATCH", "内容和你看到的不一致，请重新查看");
      if (p.status === "committed") return { p, revision: this.revisionOf(id), repeated: true };
      if (p.status === "stale") throw new ArcError("STALE", "事实已经更新，请刷新提案后再确认");
      if (p.status !== "awaiting_author") throw new ArcError("NOT_AWAITING", "这个提案不在等你确认", { status: p.status });
      const content = contentOf(p);
      const problems = p.base_revision === this.head(p.book_id) ? this.problems(p.book_id, content) : ["基于的修订号已过期"];
      if (problems.length) throw new ArcError("STALE", "事实或章节已经更新，请刷新提案后再确认", { problems });
      const citations = this.staleCitations(p);
      if (citations.length && !acknowledgeStale) throw new ArcError("STALE", `写这份提案时用到的 ${citations.length} 处依据后来改过，请看过后再决定`, { citations });
      const issues = this.blockingIssues(p);
      if (issues.length && !overrideReason) throw new ArcError("CONFLICT", `有 ${issues.length} 处硬冲突没有解决，需要你写明理由才能确认`, { issues });
      const revision = this.apply(p);
      const reason = [...(citations.length ? ["作者知道依据已更新，仍然确认"] : []), ...(issues.length ? [`作者放行硬冲突：${overrideReason}`] : [])].join("；");
      if (reason) this.run("UPDATE proposals SET reason=? WHERE id=?", reason, p.id);
      return { p, revision, repeated: false };
    });
    if (!result.repeated) this.changed(p.book_id, "facts", "proposals", "chapters");
    return result;
  }

  private revisionOf(proposalId: string): number { return this.one<{ revision: number }>("SELECT revision FROM commits WHERE proposal_id=?", proposalId)!.revision; }

  /** Runs inside the caller's transaction. Returns the new revision. */
  private apply(p: ProposalRow): number {
    const content = contentOf(p), revision = this.head(p.book_id) + 1;
    this.run("UPDATE proposals SET status='confirmed', confirmed_by='author', confirmed_hash=content_hash, decided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", p.id);
    const commitId = Number(this.run("INSERT INTO commits (book_id,revision,proposal_id) VALUES (?,?,?)", p.book_id, revision, p.id).lastInsertRowid);
    for (const c of content.changes) {
      this.run("INSERT INTO entity_versions (book_id,kind,entity_id,version,commit_id,body) VALUES (?,?,?,?,?,?)", p.book_id, c.kind, c.id, c.expectVersion + 1, commitId, JSON.stringify(c.body));
    }
    if (content.chapter) {
      const c = content.chapter;
      this.run("INSERT INTO chapter_revisions (book_id,number,rev,origin,commit_id,title,text) VALUES (?,?,?,?,?,?,?)", p.book_id, c.number, c.baseRev + 1, p.kind === "undo" ? "undo" : "proposal", commitId, c.title, c.text);
    }
    this.run("UPDATE proposals SET status='committed' WHERE id=?", p.id);
    this.run("UPDATE proposals SET status='stale', reason='其他提案先落盘' WHERE book_id=? AND status='awaiting_author'", p.book_id);
    return revision;
  }

  undo(bookId: string, revision: number): Output<"commits.undo"> {
    this.requireBook(bookId);
    if (this.undoable(bookId) === revision) this.beforeCommit();
    const result = tx(this.db, () => {
      const target = this.one<ProposalRow & { commit_id: number }>("SELECT p.*, c.id commit_id FROM commits c JOIN proposals p ON p.id=c.proposal_id WHERE c.book_id=? AND c.revision=?", bookId, revision);
      if (!target) throw new ArcError("NOT_FOUND", `没有第 ${revision} 次提交`);
      if (target.status === "reverted") return { revision: this.revisionOf(this.one<{ id: string }>("SELECT id FROM proposals WHERE undoes=?", target.id)!.id), repeated: true };
      const latest = this.undoable(bookId);
      if (target.kind === "undo" || latest !== revision) throw new ArcError("NOT_LATEST", latest === undefined ? "没有可以撤销的提交" : `只能先撤销最新的第 ${latest} 次提交`, { revision: latest ?? null });
      const content: ProposalContent = { title: `撤销：${contentOf(target).title}`.slice(0, 200), changes: this.inverseChanges(bookId, target.commit_id), chapter: this.inverseChapter(bookId, target.commit_id) };
      const problems = this.problems(bookId, content, true);
      if (problems.length) throw new ArcError("CONFLICT", "无法撤销", { problems });
      const undoRevision = this.apply(this.proposal(this.insertProposal(bookId, content, "author", target.id)));
      this.run("UPDATE proposals SET status='reverted' WHERE id=?", target.id);
      return { revision: undoRevision, repeated: false };
    });
    if (!result.repeated) this.changed(bookId, "facts", "proposals", "chapters");
    return result;
  }

  private inverseChanges(bookId: string, commitId: number): Change[] {
    const { versions } = this.entityMap(bookId);
    return this.all<{ kind: string; id: string; version: number }>("SELECT kind, entity_id id, version FROM entity_versions WHERE commit_id=? ORDER BY rowid DESC", commitId).map((e) => {
      const previous = this.one<{ body: string }>("SELECT body FROM entity_versions WHERE book_id=? AND kind=? AND entity_id=? AND version=?", bookId, e.kind, e.id, e.version - 1);
      return { kind: e.kind, id: e.id, expectVersion: versions.get(`${e.kind}/${e.id}`)!, body: previous ? JSON.parse(previous.body) : null } as Change;
    });
  }

  private inverseChapter(bookId: string, commitId: number): ChapterDraft | null {
    const committed = this.one<{ number: number; rev: number; title: string; text: string | null }>("SELECT number, rev, title, text FROM chapter_revisions WHERE commit_id=?", commitId);
    if (!committed) return null;
    const current = this.chapterRow(bookId, committed.number)!;
    if (this.one("SELECT 1 FROM chapter_revisions WHERE book_id=? AND number=? AND origin='author' AND rev>?", bookId, committed.number, committed.rev)) {
      throw new ArcError("HUMAN_EDITED", `你改过第 ${committed.number} 章，所以没有撤销`, { number: committed.number, committed: committed.text, current: current.text });
    }
    const previous = this.one<{ title: string; text: string | null }>("SELECT title, text FROM chapter_revisions WHERE book_id=? AND number=? AND rev=?", bookId, committed.number, committed.rev - 1);
    return { number: committed.number, title: previous?.title ?? committed.title, text: previous?.text ?? null, baseRev: current.rev };
  }

  // ── references and settings ────────────────────────────────────────────────

  saveReference(input: { id?: string | undefined; bookId: string | null; title: string; text: string }): Output<"references.save"> {
    const id = input.id ?? `r-${randomUUID()}`;
    tx(this.db, () => {
      if (input.bookId) this.requireBook(input.bookId);
      const old = input.id === undefined ? undefined : this.reference(id);
      if (old && old.title === input.title && old.text === input.text && old.book_id === input.bookId) return;
      this.run("INSERT INTO reference_versions (id,version,book_id,title,text) VALUES (?,?,?,?,?)", id, (old?.version ?? 0) + 1, input.bookId, input.title, input.text);
    });
    this.emit({ topic: "references" });
    return referenceOut(this.reference(id));
  }
  removeReference(id: string): void {
    tx(this.db, () => {
      const old = this.reference(id);
      this.run("INSERT INTO reference_versions (id,version,book_id,title,text) VALUES (?,?,?,?,NULL)", id, old.version + 1, old.book_id, old.title);
    });
    this.emit({ topic: "references" });
  }
  saveSettings(value: Settings): Settings {
    const reserved = Object.entries(value.stages).filter(([, c]) => c.backend === "api").map(([stage]) => stage);
    if (reserved.length) throw new ArcError("INVALID", "API 后端还没有接入，请选择 claude 或 agy", { problems: reserved });
    tx(this.db, () => this.run("INSERT INTO settings (id,value) VALUES (1,?) ON CONFLICT (id) DO UPDATE SET value=excluded.value", JSON.stringify(value)));
    this.emit({ topic: "settings" });
    return this.settings();
  }

  // ── the author's own text and preferences ──────────────────────────────────

  editChapter(bookId: string, number: number, baseRev: number, title: string, text: string): Output<"chapters.edit"> {
    const row = tx(this.db, () => {
      const current = this.chapterRow(bookId, number);
      if (!current || current.text === null) throw new ArcError("NOT_FOUND", "没有这一章");
      if (current.text === text && current.title === title) return current;
      if (current.rev !== baseRev) throw new ArcError("STALE", "这一章已有更新的版本，请重新加载后再保存", { rev: current.rev });
      this.run("INSERT INTO chapter_revisions (book_id,number,rev,origin,title,text) VALUES (?,?,?,'author',?,?)", bookId, number, baseRev + 1, title, text);
      this.run("UPDATE proposals SET status='stale', reason='作者修改了这一章' WHERE book_id=? AND status='awaiting_author' AND json_extract(content,'$.chapter.number')=?", bookId, number);
      this.suggestFromEdits();
      return this.chapterRow(bookId, number)!;
    });
    this.changed(bookId, "chapters", "proposals");
    this.emit({ topic: "preferences" });
    return chapterOut(row);
  }

  private suggestFromEdits(): void {
    const edits = this.all<{ before: string; after: string; place: string }>(`
      SELECT b.text before, a.text after, a.book_id || '#' || a.number place FROM chapter_revisions a
      JOIN chapter_revisions b ON b.book_id=a.book_id AND b.number=a.number AND b.rev=a.rev-1
      WHERE a.origin='author' AND b.text IS NOT NULL ORDER BY a.rowid DESC LIMIT 60`);
    const names = new Set(this.all<{ name: string }>("SELECT DISTINCT json_extract(body,'$.name') name FROM entity_versions WHERE kind IN ('character','item') AND body<>'null'").map((r) => r.name));
    for (const { word, places } of removedWords(edits, names)) this.insertCandidate({ type: "avoid_word", word }, "edits", `你在 ${places} 章里都删掉了“${word}”`);
  }

  /** No-op when the topic was ever decided or is already waiting: a rejected suggestion does not come back. */
  private insertCandidate(rule: PreferenceRule, source: "edits" | "model", evidence: string): void {
    const topic = topicOf(rule);
    if (!this.one("SELECT 1 FROM preferences WHERE topic=?", topic)) this.run("INSERT INTO preferences (topic,rule,status,source,evidence) VALUES (?,?,'candidate',?,?)", topic, JSON.stringify(rule), source, evidence);
  }
  suggestPreference(rule: PreferenceRule, evidence: string): void {
    tx(this.db, () => this.insertCandidate(rule, "model", evidence));
    this.emit({ topic: "preferences" });
  }

  addPreference(rule: PreferenceRule): Output<"preferences.add"> {
    return this.preference(() => {
      const same = this.one<{ id: number }>("SELECT id FROM preferences WHERE topic=? AND status='confirmed' AND rule=?", topicOf(rule), JSON.stringify(rule));
      if (same) return same.id;
      const id = Number(this.run("INSERT INTO preferences (topic,rule,status,source,evidence) VALUES (?,?,'candidate','author','作者直接填写')", topicOf(rule), JSON.stringify(rule)).lastInsertRowid);
      this.confirmPreference(id);
      return id;
    });
  }
  decidePreference(id: number, decision: "confirm" | "reject"): Output<"preferences.decide"> {
    return this.preference(() => {
      const row = this.one<{ status: string }>("SELECT status FROM preferences WHERE id=?", id);
      if (!row) throw new ArcError("NOT_FOUND", "没有这条偏好");
      const wanted = decision === "confirm" ? "confirmed" : "rejected";
      if (row.status === wanted) return id;
      if (row.status !== "candidate") throw new ArcError("NOT_AWAITING", "这条偏好已经处理过了", { status: row.status });
      if (decision === "confirm") this.confirmPreference(id);
      else this.run("UPDATE preferences SET status='rejected' WHERE id=?", id);
      return id;
    });
  }
  private confirmPreference(id: number): void {
    const old = this.one<{ id: number }>("SELECT o.id FROM preferences o JOIN preferences n ON n.topic=o.topic WHERE n.id=? AND o.status='confirmed'", id);
    if (old) this.run("UPDATE preferences SET status='superseded' WHERE id=?", old.id);
    this.run("UPDATE preferences SET status='confirmed', confirmed_by='author', supersedes=? WHERE id=?", old?.id ?? null, id);
  }
  private preference(body: () => number): Output<"preferences.add"> {
    const id = tx(this.db, body);
    this.emit({ topic: "preferences" });
    return preferenceOut(this.one("SELECT * FROM preferences WHERE id=?", id)!);
  }
}

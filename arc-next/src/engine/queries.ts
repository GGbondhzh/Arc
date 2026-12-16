import type { DatabaseSync } from "node:sqlite";
import { DEFAULT_SETTINGS, Settings, Tuning, type Body, type Citation, type Issue, type JobSpec, type JobStatus, type Kind, type Language, type PreferenceRule, type ProposalContent, type ProposalStatus, type Review, type StepName } from "../shared/domain.ts";
import type { Entity, Output } from "../shared/ipc.ts";
import { keyOf, type EntityRow } from "./domain/changes.ts";
import { ArcError } from "./errors.ts";
import { MICRO } from "./models/pricing.ts";

export interface ProposalRow {
  seq: number; id: string; book_id: string; kind: "change" | "undo"; source: "author" | "model"; undoes: string | null;
  base_revision: number; status: ProposalStatus; content: string; content_hash: string; reason: string | null; created_at: string; decided_at: string | null;
}
export interface ChapterRow { number: number; rev: number; origin: "proposal" | "author" | "undo"; commit_id: number | null; title: string; text: string | null; created_at: string }
interface PreferenceRow { id: number; rule: string; status: "candidate" | "confirmed" | "rejected" | "superseded"; source: "author" | "edits" | "model"; evidence: string; supersedes: number | null; created_at: string }

export interface JobRow {
  seq: number; id: string; book_id: string; kind: "foundation" | "chapter"; chapter: number | null; spec: string; status: JobStatus;
  error_code: string | null; error: string | null; proposal_id: string | null; created_at: string; updated_at: string;
}
export interface ReferenceRow { id: string; version: number; book_id: string | null; title: string; text: string; created_at: string }
export const referenceOut = (r: ReferenceRow): Output<"references.list">[number] => ({ id: r.id, bookId: r.book_id, title: r.title, version: r.version, chars: r.text.replace(/\s/g, "").length, updatedAt: r.created_at });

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
      evidence: this.evidence(p),
    };
  }

  // ── what a draft was based on ──────────────────────────────────────────────

  private evidence(p: ProposalRow): Output<"proposals.get">["evidence"] {
    const row = this.one<{ job_id: string; citations: string; issues: string; gaps: string; reviews: string }>("SELECT job_id, citations, issues, gaps, reviews FROM proposal_evidence WHERE proposal_id=?", p.id);
    if (!row) return null;
    const waiting = p.status === "awaiting_author";
    return {
      jobId: row.job_id, issues: JSON.parse(row.issues) as Issue[], gaps: JSON.parse(row.gaps) as string[], reviews: JSON.parse(row.reviews) as Review[],
      citations: (JSON.parse(row.citations) as Citation[]).map((c) => ({ ...c, stale: waiting && this.sourceVersion(p.book_id, c) !== c.version })),
    };
  }
  staleCitations(p: ProposalRow): Citation[] {
    return (this.evidence({ ...p, status: "awaiting_author" })?.citations ?? []).filter((c) => c.stale).map(({ stale: _, ...c }) => c);
  }
  blockingIssues(p: ProposalRow): Issue[] { return (this.evidence(p)?.issues ?? []).filter((i) => i.level === "block"); }
  localization(hash: string): string | undefined { return this.one<{ text: string }>("SELECT text FROM localizations WHERE hash=?", hash)?.text; }
  /** 0 when the source is gone or no longer applies. */
  sourceVersion(bookId: string, c: Pick<Citation, "source" | "id">): number {
    if (c.source === "preference") return this.one("SELECT 1 FROM preferences WHERE id=? AND status='confirmed'", Number(c.id)) ? 1 : 0;
    if (c.source === "reference") return this.one<{ version: number }>("SELECT version FROM current_references WHERE id=?", c.id)?.version ?? 0;
    if (c.source === "chapter") return this.one<{ rev: number }>("SELECT rev FROM current_chapters WHERE book_id=? AND number=?", bookId, Number(c.id))?.rev ?? 0;
    const [kind = "", id = ""] = c.id.split("/");
    return this.one<{ version: number }>("SELECT version FROM current_entities WHERE book_id=? AND kind=? AND entity_id=?", bookId, kind, id)?.version ?? 0;
  }
  /** Characters, hooks and items move with every chapter; only settings, secrets and references count as a changed premise. */
  affectedChapters(bookId: string): Output<"chapters.affected"> {
    this.requireBook(bookId);
    const rows = this.all<{ number: number; title: string; commit_id: number; citations: string }>(`
      SELECT c.number, c.title, r.commit_id, e.citations FROM current_chapters c
      JOIN chapter_revisions r ON r.book_id=c.book_id AND r.number=c.number AND r.rev=(SELECT MAX(rev) FROM chapter_revisions WHERE book_id=c.book_id AND number=c.number AND origin='proposal' AND rev<=c.rev)
      JOIN commits k ON k.id=r.commit_id JOIN proposal_evidence e ON e.proposal_id=k.proposal_id WHERE c.book_id=? ORDER BY c.number`, bookId);
    return rows.flatMap(({ number, title, commit_id, citations }) => {
      const sources = (JSON.parse(citations) as Citation[]).flatMap((c) => {
        if (c.source !== "reference" && !/^(setting|secret)\//.test(c.id)) return [];
        const [kind = "", id = ""] = c.id.split("/");
        const own = c.source === "entity" ? this.one<{ version: number }>("SELECT version FROM entity_versions WHERE commit_id=? AND kind=? AND entity_id=?", commit_id, kind, id)?.version : undefined;
        const currentVersion = this.sourceVersion(bookId, c), usedVersion = own ?? c.version;
        return currentVersion === usedVersion ? [] : [{ source: c.source, id: c.id, label: c.label, usedVersion, currentVersion }];
      });
      return sources.length ? [{ number, title, sources }] : [];
    });
  }

  references(bookId: string): ReferenceRow[] { return this.all("SELECT * FROM current_references WHERE book_id IS NULL OR book_id=? ORDER BY title, id", bookId); }
  reference(id: string): ReferenceRow {
    const row = this.one<ReferenceRow>("SELECT * FROM current_references WHERE id=?", id);
    if (!row) throw new ArcError("NOT_FOUND", "没有这份资料");
    return row;
  }
  settings(): Settings {
    const row = this.one<{ value: string }>("SELECT value FROM settings WHERE id=1");
    if (!row) return DEFAULT_SETTINGS;
    const value = JSON.parse(row.value) as Record<string, unknown>;
    // R2 had one backend for everything: keep the limits the author set, take the new per-stage defaults.
    if (!value.stages) { const { limits, contextTokens } = value; return Settings.parse({ ...DEFAULT_SETTINGS, limits, contextTokens }); }
    // R3 had no API backends.
    return Settings.parse({ api: DEFAULT_SETTINGS.api, ...value });
  }

  /** The version jobs use now. */
  activeTuning(): { id: number; value: Tuning } {
    const row = this.one<{ id: number; value: string }>("SELECT v.id, v.value FROM tuning_events e JOIN tuning_versions v ON v.id=e.version WHERE e.kind='activate' ORDER BY e.id DESC LIMIT 1")!;
    return { id: row.id, value: Tuning.parse(JSON.parse(row.value)) };
  }

  // ── jobs ───────────────────────────────────────────────────────────────────

  protected jobRow(id: string): JobRow {
    const row = this.one<JobRow>("SELECT * FROM jobs WHERE id=?", id);
    if (!row) throw new ArcError("NOT_FOUND", "没有这个任务");
    return row;
  }
  /** Plan tokens and API money are two budgets; a call counts in exactly one of them. */
  jobTokens(jobId: string): number { return this.one<{ n: number }>("SELECT COALESCE(SUM(c.charged),0) n FROM model_calls c JOIN job_steps s ON s.id=c.step_id WHERE s.job_id=? AND c.cost_micro IS NULL", jobId)!.n; }
  jobMicro(jobId: string): number { return this.one<{ n: number }>("SELECT COALESCE(SUM(c.cost_micro),0) n FROM model_calls c JOIN job_steps s ON s.id=c.step_id WHERE s.job_id=?", jobId)!.n; }
  protected outcomeUnknown(jobId: string): boolean {
    // Reviewers run side by side, so look at every step that was not run again since, not just the last one.
    return this.one("SELECT 1 FROM job_steps s WHERE job_id=? AND status='outcome_unknown' AND NOT EXISTS (SELECT 1 FROM job_steps t WHERE t.job_id=s.job_id AND t.name=s.name AND t.id>s.id AND t.status<>'outcome_unknown')", jobId) !== undefined;
  }
  protected jobOut(j: JobRow): Output<"jobs.start"> {
    const step = this.one<{ name: StepName }>("SELECT name FROM job_steps WHERE job_id=? ORDER BY id DESC LIMIT 1", j.id)?.name ?? null;
    return {
      id: j.id, bookId: j.book_id, kind: j.kind, chapter: j.chapter, spec: JSON.parse(j.spec) as JobSpec, status: j.status, step,
      error: j.error_code ? { code: j.error_code, message: j.error ?? "" } : null,
      outcomeUnknown: (j.status === "interrupted" || j.status === "failed") && this.outcomeUnknown(j.id),
      proposalId: j.proposal_id, proposalStatus: j.proposal_id ? this.proposal(j.proposal_id).status : null,
      tokens: this.jobTokens(j.id), apiCny: this.jobMicro(j.id) / MICRO,
      createdAt: j.created_at, updatedAt: j.updated_at,
    };
  }
  /** Before the proposal exists only the rules have spoken. */
  private jobFindings(proposalId: string | null, soFar: Issue[]): { issues: Issue[]; reviews: Review[] } {
    const done = proposalId && this.evidence(this.proposal(proposalId));
    return done ? { issues: done.issues, reviews: done.reviews } : { issues: soFar, reviews: [] };
  }
  jobs(bookId: string): Output<"jobs.list"> {
    this.requireBook(bookId);
    return this.all<JobRow>("SELECT * FROM jobs WHERE book_id=? ORDER BY seq DESC", bookId).map((j) => this.jobOut(j));
  }
  jobDetail(id: string): Output<"jobs.get"> {
    const job = this.jobOut(this.jobRow(id));
    const last = <T>(...names: StepName[]) => {
      const row = this.one<{ output: string }>(`SELECT output FROM job_steps WHERE job_id=? AND status='done' AND name IN (${names.map(() => "?").join()}) ORDER BY id DESC LIMIT 1`, id, ...names);
      return row ? JSON.parse(row.output) as T : null;
    };
    const plan = last<{ title: string }>("plan"), draft = last<{ text: string }>("draft", "revise"), context = last<NonNullable<Output<"jobs.get">["context"]>>("context");
    return {
      job,
      steps: this.all("SELECT id, name, round, status, error, started_at startedAt, ended_at endedAt FROM job_steps WHERE job_id=? ORDER BY id", id),
      calls: this.all(`SELECT c.id, s.name step, c.backend, c.model, c.effort, c.status, c.skill_hash skillHash, c.context_hash contextHash, c.tuning, c.estimate, c.charged, c.input, c.output, c.cache_read cacheRead, c.cache_write cacheWrite, c.thinking, c.cost_micro/1e6 costCny, c.duration_ms durationMs, c.error, c.started_at startedAt
        FROM model_calls c JOIN job_steps s ON s.id=c.step_id WHERE s.job_id=? ORDER BY c.id`, id),
      plan,
      context: context && { tokens: context.tokens, budget: context.budget, included: context.included, omitted: context.omitted, gaps: context.gaps },
      draft: draft && { title: plan?.title ?? "", text: draft.text },
      ...this.jobFindings(job.proposalId, last<Issue[]>("verify") ?? []),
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
  /** The book revision that confirmed this chapter. */
  chapterRevision(bookId: string, number: number): number {
    const row = this.one<{ revision: number }>("SELECT c.revision FROM chapter_revisions r JOIN commits c ON c.id=r.commit_id WHERE r.book_id=? AND r.number=? AND r.origin='proposal' ORDER BY r.rev DESC LIMIT 1", bookId, number);
    if (!row) throw new ArcError("NOT_FOUND", "没有这一章的确认记录");
    return row.revision;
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
  promptPreferences(budgetChars: number, language: Language = "zh"): { lines: string[]; ids: number[]; omitted: number } {
    const lines: string[] = [], ids: number[] = [];
    let used = 0, omitted = 0;
    for (const { id, rule } of this.preferences().filter((p) => p.status === "confirmed")) {
      const line = language === "en-zh" ? (rule.type === "avoid_word" ? `Never use the word “${rule.word}”` : rule.type === "max_sentence" ? `No sentence longer than ${rule.chars} characters` : `${rule.topic}：${rule.instruction}`)
        : rule.type === "avoid_word" ? `不要使用“${rule.word}”` : rule.type === "max_sentence" ? `单句不超过 ${rule.chars} 字` : `${rule.topic}：${rule.instruction}`;
      if (used + line.length > budgetChars) omitted++;
      else { lines.push(line); ids.push(id); used += line.length; }
    }
    return { lines, ids, omitted };
  }
}

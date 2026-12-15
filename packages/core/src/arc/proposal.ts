import { readdir, rm } from "node:fs/promises";
import { ArcError, readJsonFile, readTextFile, sha256, writeFileAtomic, writeJsonFile } from "./hash.js";
import { arcPaths } from "./paths.js";
import { applyTruthOps, loadTruth, persistTruth, truthHash, type StoryTruth } from "./truth.js";
import { blockingIssues, type AuditReport, type ChapterDraft } from "./audit.js";

/**
 * HITL chapter proposal state machine.
 *
 *   draft → audited → awaiting_author → confirmed → committed → reverted
 *     ↑________↓____________↓ (revise)        ↓
 *   any pre-commit state → rejected
 *
 * Nothing touches the chapter file or story truth before `committed`.
 * A snapshot is taken right before commit; revert is blocked when the
 * committed chapter was edited by a human afterwards (hash mismatch).
 */

export type ProposalStatus = "draft" | "audited" | "awaiting_author" | "confirmed" | "committed" | "rejected" | "reverted";
export type Actor = "model" | "author" | "system";

const TRANSITIONS: Record<ProposalStatus, ReadonlyArray<ProposalStatus>> = {
  draft: ["audited", "rejected"],
  audited: ["awaiting_author", "draft", "rejected"],
  awaiting_author: ["confirmed", "rejected", "draft"],
  confirmed: ["committed", "rejected"],
  committed: ["reverted"],
  rejected: [],
  reverted: [],
};

export function canTransition(from: ProposalStatus, to: ProposalStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export interface ProposalHistoryEntry {
  readonly from: ProposalStatus | null;
  readonly to: ProposalStatus;
  readonly actor: Actor;
  readonly at: string;
  readonly note?: string;
}

export interface ChapterProposal extends ChapterDraft {
  readonly id: string;
  readonly status: ProposalStatus;
  readonly baseRevision: number;
  readonly revisions: number;
  readonly audit?: AuditReport;
  /** Blocking issue codes the author explicitly accepted when confirming. */
  readonly authorOverrides?: ReadonlyArray<string>;
  readonly commit?: { readonly chapterHash: string; readonly truthRevision: number; readonly committedAt: string };
  readonly history: ReadonlyArray<ProposalHistoryEntry>;
}

interface Snapshot {
  readonly proposalId: string;
  readonly takenAt: string;
  readonly truth: StoryTruth;
  readonly previousChapterText: string | null;
}

export class ProposalStore {
  constructor(private readonly bookDir: string, private readonly now: () => string = () => new Date().toISOString()) {}

  async get(id: string): Promise<ChapterProposal> {
    const p = await readJsonFile<ChapterProposal>(arcPaths.proposal(this.bookDir, id));
    if (!p) throw new ArcError("ARC_PROPOSAL_MISSING", `No proposal "${id}"`);
    return p;
  }

  async list(): Promise<ChapterProposal[]> {
    let names: string[] = [];
    try { names = await readdir(arcPaths.proposalsDir(this.bookDir)); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    const all = await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => this.get(n.slice(0, -5))));
    return all.sort((a, b) => a.id.localeCompare(b.id));
  }

  private async save(p: ChapterProposal): Promise<ChapterProposal> {
    await writeJsonFile(arcPaths.proposal(this.bookDir, p.id), p);
    return p;
  }

  private move(p: ChapterProposal, to: ProposalStatus, actor: Actor, patch: Partial<ChapterProposal> = {}, note?: string): ChapterProposal {
    if (!canTransition(p.status, to)) {
      throw new ArcError("ARC_ILLEGAL_TRANSITION", `Proposal "${p.id}": ${p.status} → ${to} is not allowed`, { from: p.status, to });
    }
    return { ...p, ...patch, status: to, history: [...p.history, { from: p.status, to, actor, at: this.now(), ...(note ? { note } : {}) }] };
  }

  /** Model-facing: create a draft proposal. Never writes chapter or truth. */
  async create(draft: ChapterDraft, actor: Actor = "model"): Promise<ChapterProposal> {
    const truth = await loadTruth(this.bookDir);
    const existing = (await this.list()).filter((p) => p.chapter === draft.chapter).length;
    const id = `ch${String(draft.chapter).padStart(4, "0")}-p${existing + 1}`;
    return this.save({
      ...draft, id, status: "draft", baseRevision: truth.revision, revisions: 0,
      history: [{ from: null, to: "draft", actor, at: this.now() }],
    });
  }

  async attachAudit(id: string, audit: AuditReport): Promise<ChapterProposal> {
    const p = await this.get(id);
    return this.save(this.move(p, "audited", "system", { audit }, `verdict=${audit.verdict}`));
  }

  async submitToAuthor(id: string): Promise<ChapterProposal> {
    return this.save(this.move(await this.get(id), "awaiting_author", "system"));
  }

  /** Replace draft content after audit feedback; the proposal must be re-audited. */
  async revise(id: string, draft: ChapterDraft, actor: Actor): Promise<ChapterProposal> {
    const p = await this.get(id);
    if (draft.chapter !== p.chapter) throw new ArcError("ARC_PROPOSAL_MISMATCH", "Revision targets a different chapter");
    const { audit: _drop, ...rest } = p;
    return this.save(this.move({ ...rest, ...draft } as ChapterProposal, "draft", actor, { revisions: p.revisions + 1 }, "revised"));
  }

  /**
   * Author decision. Only the author may confirm or reject. Confirming over
   * blocking audit issues requires naming each overridden issue code.
   */
  async authorDecide(
    id: string,
    decision: "confirm" | "reject",
    options: { readonly actor: Actor; readonly overrideIssueCodes?: ReadonlyArray<string>; readonly note?: string },
  ): Promise<ChapterProposal> {
    if (options.actor !== "author") throw new ArcError("ARC_ACTOR_FORBIDDEN", `Only the author can ${decision} a proposal (got "${options.actor}")`);
    const p = await this.get(id);
    if (decision === "reject") return this.save(this.move(p, "rejected", "author", {}, options.note));
    const unresolved = p.audit ? blockingIssues(p.audit).map((i) => i.code) : [];
    const overrides = options.overrideIssueCodes ?? [];
    const missing = unresolved.filter((code) => !overrides.includes(code));
    if (missing.length) {
      throw new ArcError("ARC_UNRESOLVED_CONFLICTS", `Blocking audit issues not accepted by author: ${[...new Set(missing)].join(", ")}`, { missing });
    }
    return this.save(this.move(p, "confirmed", "author", overrides.length ? { authorOverrides: overrides } : {}, options.note));
  }

  /** Persist a confirmed proposal: snapshot → chapter file → truth → mark committed. */
  async commit(id: string): Promise<ChapterProposal> {
    const p = await this.get(id);
    if (p.status !== "confirmed") throw new ArcError("ARC_COMMIT_UNAUTHORIZED", `Proposal "${id}" is "${p.status}", not author-confirmed`, { status: p.status });
    const current = await loadTruth(this.bookDir);
    const chapterPath = arcPaths.chapter(this.bookDir, p.chapter);
    const chapterBody = renderChapter(p);
    const snapshotPath = arcPaths.snapshot(this.bookDir, id);
    const existingSnapshot = await readJsonFile<Snapshot>(snapshotPath);

    // Crash recovery: truth already advanced by this proposal → only finish bookkeeping.
    if (existingSnapshot && current.revision === p.baseRevision + 1
        && truthHash(applyTruthOps(existingSnapshot.truth, p.ops, p.chapter)) === truthHash(current)) {
      await writeFileAtomic(chapterPath, chapterBody);
    } else {
      const next = applyTruthOps(current, p.ops, p.chapter);
      const snapshot: Snapshot = { proposalId: id, takenAt: this.now(), truth: current, previousChapterText: await readTextFile(chapterPath) };
      await writeJsonFile(snapshotPath, snapshot);
      await persistTruth(this.bookDir, next, { kind: "commit", proposalId: id });
      await writeFileAtomic(chapterPath, chapterBody);
    }
    const after = await loadTruth(this.bookDir);
    return this.save(this.move(p, "committed", "system", {
      commit: { chapterHash: sha256(chapterBody), truthRevision: after.revision, committedAt: this.now() },
    }));
  }

  /** Undo a commit. Blocked if the chapter file was edited by a human after commit. */
  async revert(id: string, options: { readonly actor: Actor }): Promise<ChapterProposal> {
    if (options.actor !== "author") throw new ArcError("ARC_ACTOR_FORBIDDEN", "Only the author can revert a commit");
    const p = await this.get(id);
    if (p.status !== "committed" || !p.commit) throw new ArcError("ARC_REVERT_UNAUTHORIZED", `Proposal "${id}" is not committed`);
    const chapterPath = arcPaths.chapter(this.bookDir, p.chapter);
    const onDisk = await readTextFile(chapterPath);
    const diskHash = onDisk === null ? null : sha256(onDisk);
    if (diskHash !== p.commit.chapterHash) {
      throw new ArcError("ARC_HUMAN_EDITED", `Chapter ${p.chapter} was changed after commit; revert blocked to protect human edits`, {
        expectedHash: p.commit.chapterHash, actualHash: diskHash,
      });
    }
    const snapshot = await readJsonFile<Snapshot>(arcPaths.snapshot(this.bookDir, id));
    if (!snapshot) throw new ArcError("ARC_SNAPSHOT_MISSING", `No snapshot for "${id}"`);
    await persistTruth(this.bookDir, snapshot.truth, { kind: "revert", proposalId: id });
    if (snapshot.previousChapterText === null) await rm(chapterPath, { force: true });
    else await writeFileAtomic(chapterPath, snapshot.previousChapterText);
    return this.save(this.move(p, "reverted", "author"));
  }
}

export function renderChapter(p: Pick<ChapterDraft, "chapter" | "title" | "text">): string {
  return `# 第${p.chapter}章 ${p.title}\n\n${p.text.trim()}\n`;
}

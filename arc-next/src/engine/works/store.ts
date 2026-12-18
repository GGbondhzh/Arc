import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ChangeEvent, Output, WorkCards, WorkCheck, WorkProfile, WorkStats } from "../../shared/ipc.ts";
import { tx } from "../db/open.ts";
import { ArcError } from "../errors.ts";
import { MICRO } from "../models/pricing.ts";
import { sha256 } from "../store.ts";

interface ProfileRow {
  id: string; title: string; text_hash: string; stats: string; cards: string; evidence: string; gaps: string; checks: string;
  backend: string; tokens: number; cost_micro: number; content_hash: string; created_at: string;
}
export interface NewProfile {
  title: string; textHash: string; stats: WorkStats; cards: WorkCards; evidence: WorkProfile["evidence"]; gaps: string[]; checks: WorkCheck[];
  backend: string; tokens: number; costMicro: number;
}

export class WorkStore {
  private readonly db: DatabaseSync;
  private readonly emit: (event: ChangeEvent) => void;
  constructor(db: DatabaseSync, emit: (event: ChangeEvent) => void) { this.db = db; this.emit = emit; }

  add(p: NewProfile): WorkProfile {
    const id = `wp-${randomUUID()}`, stats = JSON.stringify(p.stats), cards = JSON.stringify(p.cards), evidence = JSON.stringify(p.evidence), gaps = JSON.stringify(p.gaps), checks = JSON.stringify(p.checks);
    const hash = sha256(JSON.stringify([p.title, p.textHash, stats, cards, evidence, gaps, checks]));
    tx(this.db, () => this.db.prepare(`INSERT INTO work_profiles (id,title,text_hash,stats,cards,evidence,gaps,checks,backend,tokens,cost_micro,content_hash)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, p.title, p.textHash, stats, cards, evidence, gaps, checks, p.backend, p.tokens, p.costMicro, hash));
    this.emit({ topic: "works" });
    return this.get(id);
  }
  private row(id: string): ProfileRow {
    const row = this.db.prepare("SELECT * FROM work_profiles WHERE id=?").get(id) as ProfileRow | undefined;
    if (!row) throw new ArcError("NOT_FOUND", "没有这份提炼结果");
    return row;
  }
  private summary(r: ProfileRow): Output<"works.list">[number] {
    return { id: r.id, createdAt: r.created_at, title: r.title, chars: (JSON.parse(r.stats) as WorkStats).chars, backend: r.backend, tokens: r.tokens, costCny: r.cost_micro / MICRO, warnings: (JSON.parse(r.checks) as unknown[]).length };
  }
  list(): Output<"works.list"> {
    return (this.db.prepare("SELECT * FROM work_profiles ORDER BY seq DESC LIMIT 50").all() as unknown as ProfileRow[]).map((r) => this.summary(r));
  }
  get(id: string): WorkProfile {
    const r = this.row(id);
    const applied = this.db.prepare("SELECT book_id bookId, proposal_id proposalId, created_at at FROM work_links WHERE profile_id=? ORDER BY created_at").all(id) as Array<{ bookId: string; proposalId: string; at: string }>;
    return {
      ...this.summary(r), stats: JSON.parse(r.stats) as WorkStats, cards: JSON.parse(r.cards) as WorkCards, evidence: JSON.parse(r.evidence) as WorkProfile["evidence"],
      gaps: JSON.parse(r.gaps) as string[], checks: JSON.parse(r.checks) as WorkCheck[], contentHash: r.content_hash, applied,
    };
  }
  link(profileId: string, proposalId: string, bookId: string): void {
    const r = this.row(profileId);
    this.db.prepare("INSERT INTO work_links (proposal_id,profile_id,profile_hash,book_id) VALUES (?,?,?,?)").run(proposalId, profileId, r.content_hash, bookId);
  }
}

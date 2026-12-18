import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ChangeEvent, MarketCheck, MarketEntry, MarketFindings, MarketOrigin, MarketReport, MarketScope, MarketSource, MarketTier, Output } from "../../shared/ipc.ts";
import { tx } from "../db/open.ts";
import { ArcError } from "../errors.ts";
import { MICRO } from "../models/pricing.ts";
import { sha256 } from "../store.ts";

interface SourceRow {
  id: string; tier: MarketTier; origin: MarketOrigin; platform: string | null; chart: string | null; title: string; url: string | null;
  window_end: string | null; text: string; entries: string; notes: string; content_hash: string; fetched_at: string;
}
interface ReportRow {
  id: string; scope: MarketScope; book_id: string | null; brief: string; sources: string; findings: string; checks: string;
  backend: string; tokens: number; cost_micro: number; content_hash: string; created_at: string;
}
export interface NewSource {
  tier: MarketTier; origin: MarketOrigin; platform: string | null; chart: string | null; title: string; url: string | null;
  windowEnd: string | null; text: string; entries: MarketEntry[]; notes: string[];
}
export interface NewReport {
  scope: MarketScope; bookId: string | null; brief: string; sourceIds: string[]; findings: MarketFindings; checks: MarketCheck[];
  backend: string; tokens: number; costMicro: number;
}
export interface StoredSource extends MarketSource { text: string; entries: MarketEntry[] }

const summaryOf = (s: SourceRow): MarketSource => ({
  id: s.id, tier: s.tier, origin: s.origin, platform: s.platform, chart: s.chart, title: s.title, url: s.url, fetchedAt: s.fetched_at, windowEnd: s.window_end,
  chars: s.text.replace(/\s/g, "").length, entryCount: (JSON.parse(s.entries) as unknown[]).length, notes: JSON.parse(s.notes) as string[],
});

export class MarketStore {
  private readonly db: DatabaseSync;
  private readonly emit: (event: ChangeEvent) => void;
  constructor(db: DatabaseSync, emit: (event: ChangeEvent) => void) { this.db = db; this.emit = emit; }

  addSource(s: NewSource): MarketSource {
    const id = `ms-${randomUUID()}`, entries = JSON.stringify(s.entries);
    tx(this.db, () => this.db.prepare(`INSERT INTO market_sources (id,tier,origin,platform,chart,title,url,window_end,text,entries,notes,content_hash)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, s.tier, s.origin, s.platform, s.chart, s.title, s.url, s.windowEnd, s.text, entries, JSON.stringify(s.notes), sha256(`${s.text}\n${entries}`)));
    this.emit({ topic: "market" });
    return this.source(id);
  }
  hide(id: string): void {
    this.source(id);
    tx(this.db, () => this.db.prepare("INSERT OR IGNORE INTO market_hidden (source_id) VALUES (?)").run(id));
    this.emit({ topic: "market" });
  }
  sources(): MarketSource[] {
    return (this.db.prepare("SELECT * FROM market_sources WHERE id NOT IN (SELECT source_id FROM market_hidden) ORDER BY fetched_at DESC, rowid DESC LIMIT 60").all() as unknown as SourceRow[]).map(summaryOf);
  }
  private row(id: string): SourceRow {
    const row = this.db.prepare("SELECT * FROM market_sources WHERE id=?").get(id) as SourceRow | undefined;
    if (!row) throw new ArcError("NOT_FOUND", "没有这份资料");
    return row;
  }
  source(id: string): MarketSource { return summaryOf(this.row(id)); }
  sourceDetail(id: string): StoredSource { const row = this.row(id); return { ...summaryOf(row), text: row.text, entries: JSON.parse(row.entries) as MarketEntry[] }; }
  latestPerChart(): Array<{ chart: string; id: string; at: string }> {
    return this.db.prepare("SELECT chart, id, MAX(fetched_at) at FROM market_sources WHERE chart IS NOT NULL GROUP BY chart").all() as Array<{ chart: string; id: string; at: string }>;
  }
  fetchedTodayForChart(chart: string): MarketSource | null {
    const row = this.db.prepare("SELECT * FROM market_sources WHERE chart=? AND date(fetched_at,'localtime')=date('now','localtime') ORDER BY fetched_at DESC, rowid DESC LIMIT 1").get(chart) as SourceRow | undefined;
    return row ? summaryOf(row) : null;
  }

  addReport(r: NewReport): MarketReport {
    const id = `mr-${randomUUID()}`, sources = JSON.stringify(r.sourceIds), findings = JSON.stringify(r.findings), checks = JSON.stringify(r.checks);
    const hash = sha256(JSON.stringify([r.scope, r.bookId, r.brief, sources, findings, checks]));
    tx(this.db, () => this.db.prepare(`INSERT INTO market_reports (id,scope,book_id,brief,sources,findings,checks,backend,tokens,cost_micro,content_hash)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, r.scope, r.bookId, r.brief, sources, findings, checks, r.backend, r.tokens, r.costMicro, hash));
    this.emit({ topic: "market" });
    return this.report(id);
  }
  private reportRow(id: string): ReportRow {
    const row = this.db.prepare("SELECT * FROM market_reports WHERE id=?").get(id) as ReportRow | undefined;
    if (!row) throw new ArcError("NOT_FOUND", "没有这份报告");
    return row;
  }
  private summary(r: ReportRow): Output<"market.reports.list">[number] {
    const checks = JSON.parse(r.checks) as MarketCheck[], sourceIds = JSON.parse(r.sources) as string[];
    return {
      id: r.id, createdAt: r.created_at, scope: r.scope, bookId: r.book_id, brief: r.brief, sourceIds, evidenceBased: sourceIds.length > 0,
      backend: r.backend, tokens: r.tokens, costCny: r.cost_micro / MICRO,
      blocks: checks.filter((c) => c.level === "block").length, warnings: checks.filter((c) => c.level === "warn").length,
    };
  }
  reports(): Output<"market.reports.list"> {
    return (this.db.prepare("SELECT * FROM market_reports ORDER BY seq DESC LIMIT 50").all() as unknown as ReportRow[]).map((r) => this.summary(r));
  }
  report(id: string): MarketReport {
    const r = this.reportRow(id), summary = this.summary(r);
    const applied = this.db.prepare("SELECT book_id bookId, proposal_id proposalId, created_at at FROM market_links WHERE report_id=? ORDER BY created_at").all(id) as Array<{ bookId: string; proposalId: string; at: string }>;
    return { ...summary, findings: JSON.parse(r.findings) as MarketFindings, checks: JSON.parse(r.checks) as MarketCheck[], sources: summary.sourceIds.map((s) => this.source(s)), contentHash: r.content_hash, applied };
  }
  link(reportId: string, proposalId: string, bookId: string): void {
    const r = this.reportRow(reportId);
    this.db.prepare("INSERT INTO market_links (proposal_id,report_id,report_hash,book_id) VALUES (?,?,?,?)").run(proposalId, reportId, r.content_hash, bookId);
  }
}

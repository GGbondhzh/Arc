import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tx } from "../db/open.ts";
import { ModelError } from "./errors.ts";

/** One ledger for every backend and process on this Mac, so the cap is shared. */
export const LEDGER_PATH = join(homedir(), "Library", "Application Support", "Arc Next", "quota.db");
export const TRIAL_CAP = 2_000_000;

/** thinking is the part of output spent on thinking, where the service reports it. */
export interface Usage { input: number; output: number; cacheWrite: number; cacheRead: number; thinking?: number }
export const usageTotal = (u: Usage) => u.input + u.output + u.cacheWrite + u.cacheRead;

/**
 * Upper-biased token estimate: CJK counts 1.5 per character, everything else 1 per 2.5.
 * Calibrated against real calls in R0 (see R0_REPORT); it must not under-estimate.
 */
export function estimateTokens(text: string): number {
  const cjk = text.match(/[　-鿿＀-￯]/g)?.length ?? 0;
  return Math.ceil(cjk * 1.5 + (text.length - cjk) / 2.5);
}

/**
 * Reserve before calling, settle after. A reservation with no usage (crash, timeout)
 * stays charged at its full estimate: unknown spend is never treated as free.
 */
export class Ledger {
  private readonly db: DatabaseSync;
  readonly cap: number;
  /** Optional ceiling per local calendar day, set from the author's settings. */
  dayLimit = Number.POSITIVE_INFINITY;
  constructor(path = LEDGER_PATH, cap = TRIAL_CAP) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path, { timeout: 5000 });
    this.cap = cap;
    // No WAL: switching modes ignores the busy timeout, so two processes starting together would fail.
    this.db.exec(`CREATE TABLE IF NOT EXISTS calls (
        id INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        backend TEXT NOT NULL, purpose TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('reserved','settled','unknown','released')),
        estimate INTEGER NOT NULL CHECK (estimate >= 0),
        input INTEGER, output INTEGER, cache_write INTEGER, cache_read INTEGER,
        charged INTEGER NOT NULL CHECK (charged >= 0), duration_ms INTEGER, outcome TEXT
      ) STRICT;`);
  }
  used(): number { return (this.db.prepare("SELECT COALESCE(SUM(charged),0) n FROM calls").get() as { n: number }).n; }
  today(): number { return (this.db.prepare("SELECT COALESCE(SUM(charged),0) n FROM calls WHERE date(at,'localtime')=date('now','localtime')").get() as { n: number }).n; }
  remaining(): number { return this.cap - this.used(); }

  reserve(backend: string, purpose: string, estimate: number): number {
    const need = Math.ceil(estimate);
    if (!Number.isSafeInteger(need) || need <= 0) throw new RangeError(`bad estimate ${estimate}`);
    return tx(this.db, () => {
      const used = this.used();
      if (used + need > this.cap) throw new ModelError("QUOTA_CAP", `额度不足：已用 ${used}，本次最多 ${need}，上限 ${this.cap}`);
      const today = this.today();
      if (today + need > this.dayLimit) throw new ModelError("BUDGET", `今天已用 ${today}，这次最多 ${need}，超过当天上限 ${this.dayLimit}，没有发出`);
      return Number(this.db.prepare("INSERT INTO calls (backend,purpose,state,estimate,charged) VALUES (?,?,'reserved',?,?)").run(backend, purpose, need, need).lastInsertRowid);
    });
  }
  settle(id: number, usage: Usage, durationMs: number, outcome: string): void {
    this.finish(id, "UPDATE calls SET state='settled', input=?, output=?, cache_write=?, cache_read=?, charged=?, duration_ms=?, outcome=? WHERE id=? AND state='reserved'",
      [usage.input, usage.output, usage.cacheWrite, usage.cacheRead, usageTotal(usage), durationMs, outcome]);
  }
  /** Sent, but no usage came back. */
  unknown(id: number, outcome: string): void { this.finish(id, "UPDATE calls SET state='unknown', outcome=? WHERE id=? AND state='reserved'", [outcome]); }
  /** Never sent (for example the CLI could not start). */
  release(id: number, outcome: string): void { this.finish(id, "UPDATE calls SET state='released', charged=0, outcome=? WHERE id=? AND state='reserved'", [outcome]); }
  /** Record spend measured outside this process (probes, other backends). Recorded even past the cap: it already happened. */
  record(backend: string, purpose: string, usage: Usage, durationMs = 0): void {
    const total = usageTotal(usage);
    this.db.prepare("INSERT INTO calls (backend,purpose,state,estimate,input,output,cache_write,cache_read,charged,duration_ms,outcome) VALUES (?,?,'settled',?,?,?,?,?,?,?,'recorded')")
      .run(backend, purpose, total, usage.input, usage.output, usage.cacheWrite, usage.cacheRead, total, durationMs);
  }
  summary(): Array<{ backend: string; purpose: string; calls: number; charged: number; unknown: number }> {
    return this.db.prepare(`SELECT backend, purpose, count(*) calls, sum(charged) charged, sum(state IN ('unknown','reserved')) unknown
      FROM calls WHERE state <> 'released' GROUP BY backend, purpose ORDER BY min(id)`).all() as never;
  }
  close(): void { this.db.close(); }
  private finish(id: number, sql: string, args: Array<string | number>): void {
    if (this.db.prepare(sql).run(...args, id).changes !== 1) throw new Error(`ledger call ${id} is not open`);
  }
}

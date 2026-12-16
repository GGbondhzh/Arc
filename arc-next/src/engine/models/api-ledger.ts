import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tx } from "../db/open.ts";
import { ModelError } from "./errors.ts";
import { LEDGER_PATH, type Usage } from "./ledger.ts";
import { yuan } from "./pricing.ts";

/** Money spent on API keys, shared by every process on this Mac. Kept apart from the plan's token ledger. */
export const API_LEDGER_PATH = join(dirname(LEDGER_PATH), "api-spend.db");

/** Same rules as the token ledger: reserve the worst case, settle the real price, and never treat an unknown outcome as free. */
export class ApiLedger {
  private readonly db: DatabaseSync;
  /** Yuan (in millionths) per local calendar day, from the author's settings. */
  dayLimitMicro = 0;
  constructor(path = API_LEDGER_PATH) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path, { timeout: 5000 });
    this.db.exec(`CREATE TABLE IF NOT EXISTS calls (
        id INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        backend TEXT NOT NULL, purpose TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('reserved','settled','unknown','released')),
        estimate_micro INTEGER NOT NULL CHECK (estimate_micro >= 0), cost_micro INTEGER NOT NULL CHECK (cost_micro >= 0), cny_per_usd REAL NOT NULL,
        input INTEGER, cache_read INTEGER, output INTEGER, thinking INTEGER, duration_ms INTEGER, outcome TEXT
      ) STRICT;`);
  }
  private sum(where = ""): number { return (this.db.prepare(`SELECT COALESCE(SUM(cost_micro),0) n FROM calls ${where}`).get() as { n: number }).n; }
  total(): number { return this.sum(); }
  today(): number { return this.sum("WHERE date(at,'localtime')=date('now','localtime')"); }

  reserve(backend: string, purpose: string, estimateMicro: number, cnyPerUsd: number): number {
    return tx(this.db, () => {
      const today = this.today();
      // A call that costs nothing is always allowed, also after the limit was lowered below what is already spent.
      if (estimateMicro > 0 && today + estimateMicro > this.dayLimitMicro) throw new ModelError("BUDGET", `API 今天已花 ${yuan(today)}，这次最多 ${yuan(estimateMicro)}，超过当天上限 ${yuan(this.dayLimitMicro)}，没有发出`);
      return Number(this.db.prepare("INSERT INTO calls (backend,purpose,state,estimate_micro,cost_micro,cny_per_usd) VALUES (?,?,'reserved',?,?,?)").run(backend, purpose, estimateMicro, estimateMicro, cnyPerUsd).lastInsertRowid);
    });
  }
  settle(id: number, usage: Usage, costMicro: number, durationMs: number, outcome: string): void {
    this.finish(id, "state='settled', input=?, cache_read=?, output=?, thinking=?, cost_micro=?, duration_ms=?, outcome=?", [usage.input, usage.cacheRead, usage.output, usage.thinking ?? 0, costMicro, Math.round(durationMs), outcome]);
  }
  unknown(id: number, outcome: string): void { this.finish(id, "state='unknown', outcome=?", [outcome]); }
  release(id: number, outcome: string): void { this.finish(id, "state='released', cost_micro=0, outcome=?", [outcome]); }
  close(): void { this.db.close(); }
  private finish(id: number, set: string, args: Array<string | number>): void {
    if (this.db.prepare(`UPDATE calls SET ${set} WHERE id=? AND state='reserved'`).run(...args, id).changes !== 1) throw new Error(`api ledger call ${id} is not open`);
  }
}

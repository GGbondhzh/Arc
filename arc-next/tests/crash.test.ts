import { execFile, spawn } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findInconsistencies } from "../src/engine/consistency.ts";
import { openWriter } from "../src/engine/db/open.ts";
import { Store } from "../src/engine/store.ts";
import { scenarios } from "./support/crash-scenarios.ts";
import { digest } from "./support/world.ts";

const child = fileURLToPath(new URL("./support/crash-child.ts", import.meta.url));
const loop = fileURLToPath(new URL("./support/crash-loop.ts", import.meta.url));
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "arc-next-crash-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
/** Optional evidence log for the R1 report. */
const evidence = (row: object) => { if (process.env.ARC_CRASH_LOG) appendFileSync(process.env.ARC_CRASH_LOG, `${JSON.stringify({ node: process.versions.node, ...row })}\n`); };

function open<T>(path: string, body: (store: Store, db: ReturnType<typeof openWriter>) => T): T {
  const db = openWriter(path);
  try { return body(new Store(db), db); } finally { db.close(); }
}
function runChild(path: string, scenario: string, killAt: number, mode = "tx"): Promise<{ signal: string | null; code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = execFile(process.execPath, [child, path, scenario, String(killAt), mode], (_, stdout, stderr) => resolve({ signal: p.signalCode, code: p.exitCode, stdout, stderr }));
  });
}
let copies = 0;
function freshCopy(base: string): string {
  const home = join(dir, `c${copies++}`);
  mkdirSync(home);
  copyFileSync(base, join(home, "arc.db")); // base is closed, so its WAL has been folded in
  return join(home, "arc.db");
}
async function prepare(name: string) {
  const base = join(dir, `${name}.db`);
  const before = open(base, (store, db) => { scenarios[name]!.prepare(store); return digest(db); });
  const whole = freshCopy(base), finished = await runChild(whole, name, 0);
  expect(finished, finished.stderr).toMatchObject({ signal: null, code: 0 });
  return { base, before, after: open(whole, (_, db) => digest(db)), points: Number(finished.stdout) };
}

describe("SIGKILL before every write statement", () => {
  it.each(Object.keys(scenarios))("%s: the state is the old one or the new one, never in between", async (name) => {
    const { base, before, after, points } = await prepare(name);
    expect(after).not.toBe(before);
    expect(points).toBeGreaterThanOrEqual(3);
    let old = 0, done = 0;
    await Promise.all(Array.from({ length: points }, (_, i) => i + 1).map(async (killAt) => {
      const path = freshCopy(base);
      const run = await runChild(path, name, killAt);
      expect(run, `${name}@${killAt} ${run.stderr}`).toMatchObject({ signal: "SIGKILL" });
      open(path, (store, db) => {
        expect(findInconsistencies(db), `${name}@${killAt}`).toEqual([]);
        const state = digest(db);
        expect([before, after], `${name}@${killAt} left a partial state`).toContain(state);
        state === before ? old++ : done++;
        // The author presses the button again, or (if not repeatable) only when nothing had happened.
        if (scenarios[name]!.repeatable || state === before) scenarios[name]!.run(store);
        expect(digest(db), `${name}@${killAt} after retry`).toBe(after);
        expect(findInconsistencies(db)).toEqual([]);
      });
    }));
    // Only the last point, after COMMIT, may show the new state.
    expect([old, done]).toEqual([points - 1, 1]);
    evidence({ test: "every-statement", scenario: name, killPoints: points, keptOld: old, completed: done });
  }, 60_000);

  it("the harness itself notices when transactions are missing", async () => {
    const { base, before, after, points } = await prepare("confirm");
    let partial = 0, caught = 0;
    for (let killAt = 1; killAt <= points; killAt++) {
      const path = freshCopy(base);
      await runChild(path, "confirm", killAt, "no-tx");
      open(path, (_, db) => { 
        const state = digest(db);
        if (state === before || state === after) return;
        partial++;
        if (findInconsistencies(db).length) caught++;
      });
    }
    expect(partial).toBeGreaterThan(3);
    expect(caught).toBe(partial);
    evidence({ test: "harness-self-check", killPoints: points, partialStates: partial, caught });
  }, 60_000);
});

describe("SIGKILL at random moments", () => {
  it("never loses an acknowledged commit and never leaves a broken database", async () => {
    const home = join(dir, "random"); mkdirSync(home);
    const path = join(home, "arc.db");
    open(path, (store) => { store.createBook("书"); });
    const rounds = Number(process.env.ARC_CRASH_ROUNDS ?? 25);
    let acknowledged = 0, unacknowledged = 0;
    for (let round = 0; round < rounds; round++) {
      const lines = await new Promise<string[]>((resolve, reject) => {
        const p = spawn(process.execPath, [loop, path], { stdio: ["ignore", "pipe", "pipe"] });
        let out = "", err = "", armed = false;
        p.stdout.on("data", (d) => { out += d; if (!armed && out.split("\n").length > 2) /* first commit acknowledged */ { armed = true; setTimeout(() => p.kill("SIGKILL"), 5 + Math.random() * 120); } });
        p.stderr.on("data", (d) => { err += d; });
        p.on("close", (_, signal) => (signal === "SIGKILL" ? resolve(out.split("\n").slice(1, -1)) : reject(new Error(err))));
      });
      open(path, (store, db) => {
        expect(findInconsistencies(db), `round ${round}`).toEqual([]);
        const head = store.head(store.books()[0]!.id);
        if (lines.length) acknowledged = Number(lines.at(-1));
        // At most one commit may have finished without the answer getting out.
        expect(head - acknowledged).toBeGreaterThanOrEqual(0);
        expect(head - acknowledged).toBeLessThanOrEqual(1);
        unacknowledged += head - acknowledged;
        acknowledged = head;
      });
      // Killed between rename and pruning, then again mid-backup: 11 complete files plus .tmp and .tmp-journal.
      expect(readdirSync(join(home, "backups")).length).toBeLessThanOrEqual(13);
    }
    expect(acknowledged).toBeGreaterThanOrEqual(rounds);
    evidence({ test: "random", rounds, commits: acknowledged, finishedButUnanswered: unacknowledged });
  }, 180_000);
});

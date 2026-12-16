import { execFile } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { findInconsistencies } from "../src/engine/consistency.ts";
import { CHAPTER, engine, founded, product } from "./support/jobs.ts";
import { digest } from "./support/world.ts";

const child = fileURLToPath(new URL("./support/job-child.ts", import.meta.url));
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "arc-next-jobcrash-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

const runChild = (home: string, killAt: number) => new Promise<{ signal: string | null; stdout: string; stderr: string; sent: string[] }>((resolve) => {
  const sent = join(home, "sent.txt");
  const p = execFile(process.execPath, [child, join(home, "arc.db"), String(killAt), sent], (_, stdout, stderr) =>
    resolve({ signal: p.signalCode, stdout, stderr, sent: existsSync(sent) ? readFileSync(sent, "utf8").trim().split("\n") : [] }));
});

it("killed at any point while writing a chapter, the job continues to the same result without paying twice", async () => {
  const base = join(dir, "base"); mkdirSync(base);
  const e = engine(join(base, "arc.db")); await founded(e, 1); const before = digest(e.raw); e.close();
  const copy = (name: string) => { const home = join(dir, name); mkdirSync(home); copyFileSync(join(base, "arc.db"), join(home, "arc.db")); return home; };

  const whole = copy("whole"), finished = await runChild(whole, 0);
  expect(finished.signal, finished.stderr).toBe(null);
  const points = Number(finished.stdout), w = engine(join(whole, "arc.db"));
  const expected = product(w, w.jobs.jobs(w.store.books()[0]!.id)[0]!.proposalId!); w.close();
  expect(finished.sent).toEqual(["localize", "plan", "draft", "revise", "extract", "review.character", "review.hook", "review.timeline", "review.style"]);

  const seen = { interruptedSteps: new Set<string>(), unknown: 0, notStarted: 0, alreadyDone: 0, resumed: 0, resent: 0 };
  let next = 1;
  const worker = async () => {
    for (let killAt = next++; killAt <= points; killAt = next++) {
      const home = copy(`k${killAt}`), killed = await runChild(home, killAt), at = `kill ${killAt}`;
      expect(killed.signal, `${at} ${killed.stderr}`).toBe("SIGKILL");
      const r = engine(join(home, "arc.db"));
      r.jobs.recover();
      expect(findInconsistencies(r.raw), at).toEqual([]);
      const book = r.store.books()[0]!.id;
      let job = r.jobs.jobs(book)[0]!;
      if (job.chapter !== 2) { seen.notStarted++; expect(killed.sent, at).toEqual([]); job = (await r.run(book, CHAPTER)).job; }
      else if (job.status === "ready") seen.alreadyDone++;
      else {
        expect(digest(r.raw), `${at}: no fact or proposal before the job is done`).toBe(before);
        expect(job.status, at).toBe("interrupted");
        seen.resumed++; if (job.step) seen.interruptedSteps.add(job.step);
        if (job.outcomeUnknown) {
          seen.unknown++;
          expect(() => r.runner.resume(job.id, false), at).toThrow(/重复计费/);
          expect(r.sent, at).toEqual([]);
        }
        const unknown = job.outcomeUnknown, lost = r.jobs.jobDetail(job.id).calls.filter((c) => c.status === "unknown").length;
        expect(lost > 0, at).toBe(unknown);
        job = (await r.resume(job.id, unknown)).job;
        const total = killed.sent.length + r.sent.length;
        expect(total - finished.sent.length, `${at}: only an unknown request may be sent again`).toBeLessThanOrEqual(lost);
        expect(total, at).toBeGreaterThanOrEqual(finished.sent.length);
        seen.resent += total - finished.sent.length;
      }
      expect(job.status, `${at} ${job.error?.message}`).toBe("ready");
      expect(product(r, job.proposalId!), at).toEqual(expected);
      r.accept(job.proposalId!);
      expect(findInconsistencies(r.raw), at).toEqual([]);
      r.close();
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, availableParallelism()) }, worker));
  expect([...seen.interruptedSteps].sort()).toEqual(["context", "draft", "extract", "localize", "plan", "review.character", "review.hook", "review.style", "review.timeline", "revise", "verify"]);
  expect(seen.resent).toBeGreaterThanOrEqual(9); // each of the nine requests was lost at least once
  if (process.env.ARC_CRASH_LOG) appendFileSync(process.env.ARC_CRASH_LOG, `${JSON.stringify({ node: process.versions.node, test: "job", points, ...seen, interruptedSteps: [...seen.interruptedSteps] })}\n`);
}, 240_000);

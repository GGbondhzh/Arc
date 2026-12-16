import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { DEFAULT_SETTINGS, type JobSpec, type Settings, type StageChoice } from "../../src/shared/domain.ts";
import { openReader, openWriter } from "../../src/engine/db/open.ts";
import { JobRunner } from "../../src/engine/jobs/runner.ts";
import { JobStore } from "../../src/engine/jobs/store.ts";
import type { Backend, ModelRequest } from "../../src/engine/models/claude-cli.ts";
import { Ledger } from "../../src/engine/models/ledger.ts";
import { createScripted } from "../../src/engine/models/scripted.ts";
import { Queries } from "../../src/engine/queries.ts";
import { SKILLS_DIR } from "../../src/engine/skills/manifest.ts";
import { loadSkillPacks } from "../../src/engine/skills/packs.ts";
import { Store } from "../../src/engine/store.ts";

export const skills = loadSkillPacks(SKILLS_DIR);
export interface EngineOptions { answer?: (r: ModelRequest) => { text: string; structured?: unknown }; onSend?: (r: ModelRequest) => void; delayMs?: number; cap?: number; wrap?: (db: DatabaseSync) => DatabaseSync }

/** The engine's own wiring, minus the process around it. */
export function engine(path: string, o: EngineOptions = {}) {
  mkdirSync(dirname(path), { recursive: true });
  const raw = openWriter(path), db = o.wrap?.(raw) ?? raw, reader = openReader(path);
  const ledger = new Ledger(join(dirname(path), "quota.db"), o.cap);
  const sent: string[] = [];
  const backend = (_: StageChoice, s: Settings): Backend => {
    ledger.dayLimit = s.limits.day;
    return createScripted({ ledger, ...(o.answer ? { answer: o.answer } : {}), ...(o.delayMs ? { delayMs: o.delayMs } : {}), onSend: (r) => { sent.push(r.purpose); o.onSend?.(r); } });
  };
  const store = new Store(db), jobs = new JobStore(db, store), reads = new Queries(reader), runner = new JobRunner({ jobs, reads, backend, skills });
  const run = async (book: string, spec: JobSpec) => { const { id } = runner.start(book, spec); await runner.settled(id); return jobs.jobDetail(id); };
  const resume = async (id: string, acknowledge = false) => { runner.resume(id, acknowledge); await runner.settled(id); return jobs.jobDetail(id); };
  const accept = (proposalId: string) => store.confirm(proposalId, store.proposalDetail(proposalId).contentHash).revision;
  const limits = (l: Partial<Settings["limits"]>) => store.saveSettings({ ...DEFAULT_SETTINGS, limits: { ...DEFAULT_SETTINGS.limits, ...l } });
  return { db, raw, store, jobs, reads, runner, ledger, sent, run, resume, accept, limits, close: () => { reader.close(); raw.close(); ledger.close(); } };
}
export const FOUNDATION: JobSpec = { kind: "foundation", premise: "渡口少年与沉船", chapters: 10 };
export const CHAPTER: JobSpec = { kind: "chapter", instruction: "林烬去账房找苏晚", targetChars: 800 };
export async function founded(e: ReturnType<typeof engine>, chapters = 0): Promise<string> {
  const book = e.store.createBook("渡口").id;
  e.accept((await e.run(book, FOUNDATION)).job.proposalId!);
  for (let i = 0; i < chapters; i++) e.accept((await e.run(book, CHAPTER)).job.proposalId!);
  return book;
}
/** The proposal a job produced, without ids or times. */
export const product = (e: ReturnType<typeof engine>, proposalId: string) => { const d = e.store.proposalDetail(proposalId); return { hash: d.contentHash, citations: d.evidence!.citations, issues: d.evidence!.issues, gaps: d.evidence!.gaps, reviews: d.evidence!.reviews }; };

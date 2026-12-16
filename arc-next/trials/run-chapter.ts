// Real model, real quota: foundation + N chapters in a throwaway database. Usage: node trials/run-chapter.ts <out dir> [chapters] [claude|agy] [day limit]
// Rerun with the same directory to continue. Stops at the first failure and never acknowledges an unknown outcome by itself.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openReader, openWriter } from "../src/engine/db/open.ts";
import { JobRunner } from "../src/engine/jobs/runner.ts";
import { JobStore } from "../src/engine/jobs/store.ts";
import { createAgyCli } from "../src/engine/models/agy-cli.ts";
import { createClaudeCli, estimateClaudeCall } from "../src/engine/models/claude-cli.ts";
import { Ledger } from "../src/engine/models/ledger.ts";
import { Queries } from "../src/engine/queries.ts";
import { SKILLS_DIR, verifySkills } from "../src/engine/skills/manifest.ts";
import { loadSkillPacks } from "../src/engine/skills/packs.ts";
import { Store } from "../src/engine/store.ts";
import { DEFAULT_SETTINGS, type JobSpec } from "../src/shared/domain.ts";

const [out = "", chapters = "1", backendName = "claude", day] = process.argv.slice(2);
if (!out) throw new Error("need an output directory");
mkdirSync(out, { recursive: true });
verifySkills(SKILLS_DIR);
const path = join(out, "arc.db"), db = openWriter(path), reader = openReader(path), ledger = new Ledger();
const store = new Store(db), jobs = new JobStore(db, store);
jobs.recover();
if (day) store.saveSettings({ ...DEFAULT_SETTINGS, limits: { ...DEFAULT_SETTINGS.limits, day: Number(day) } });
const runner = new JobRunner({ jobs, reads: new Queries(reader), skills: loadSkillPacks(SKILLS_DIR), backend: ({ effort }, { limits }) => {
  ledger.dayLimit = limits.day;
  return backendName === "agy" ? createAgyCli({ ledger, effort }) : { name: "claude", call: createClaudeCli({ ledger, effort }), estimate: estimateClaudeCall };
} });
const book = store.books()[0]?.id ?? store.createBook("试写").id;
const before = ledger.used();

async function go(spec: JobSpec): Promise<void> {
  const started = Date.now(), open = jobs.jobs(book).find((j) => j.status === "interrupted" || j.status === "failed");
  const { id } = open ? runner.resume(open.id, false) : runner.start(book, spec);
  await runner.settled(id);
  const d = jobs.jobDetail(id);
  for (const c of d.calls) console.log(`  ${c.step} ${c.status} ${c.charged} token（预占 ${c.estimate}，输出 ${c.output}）${((c.durationMs ?? 0) / 1000).toFixed(1)}s ${c.error ?? ""}`);
  console.log(`${d.job.kind} ${d.job.chapter ?? ""} → ${d.job.status}，${d.job.tokens} token，${((Date.now() - started) / 1000).toFixed(0)}s ${d.job.error?.message ?? ""}`);
  if (d.job.status !== "ready") throw new Error("stopped");
  const p = store.proposalDetail(d.job.proposalId!);
  writeFileSync(join(out, `${d.job.kind}-${d.job.chapter ?? 0}.json`), JSON.stringify({ job: d.job, steps: d.steps, calls: d.calls, plan: d.plan, context: d.context, evidence: p.evidence, content: p.content }, null, 1));
  if (p.content.chapter) writeFileSync(join(out, `chapter-${p.content.chapter.number}.md`), `# ${p.content.chapter.title}\n\n${p.content.chapter.text}\n`);
  store.confirm(p.summary.id, p.contentHash); // stands in for the author in this throwaway database only
}
try {
  if (!store.facts(book).entities.some((e) => e.id === "brief")) await go({ kind: "foundation", chapters: 60, premise: "古代江南水乡，一个替人守夜的少女发现镇上每个月圆之夜都会少一口钟，而没有人记得它们存在过。基调克制、悬疑，第三人称有限视角，主角不会武功。" });
  while (store.chapters(book).length < Number(chapters)) await go({ kind: "chapter", instruction: store.chapters(book).length ? "" : "开篇，让读者看见她发现第一口钟不见了。", targetChars: 2500 });
} catch (error) { console.error(String(error)); process.exitCode = 1; }
console.log(`本次 ${ledger.used() - before} token，累计 ${ledger.used()}，今天 ${ledger.today()}`);
reader.close(); db.close(); ledger.close();

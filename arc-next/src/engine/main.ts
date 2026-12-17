import { join } from "node:path";
import { BACKENDS, type ApiProvider, type Settings, type StageChoice } from "../shared/domain.ts";
import { requests, type ChangeEvent, type EngineMessage, type EngineRequest, type KeyMessage, type KeyStatus, type Output } from "../shared/ipc.ts";
import { createCommands } from "./commands.ts";
import { findInconsistencies } from "./consistency.ts";
import { backup } from "./db/backup.ts";
import { openReader, openWriter } from "./db/open.ts";
import { SCHEMA_VERSION } from "./db/schema.ts";
import { toFailure } from "./errors.ts";
import { CASES, CASES_HASH } from "./eval/cases.ts";
import { EvalRunner, scriptedEval } from "./eval/runner.ts";
import { EvalStore } from "./eval/store.ts";
import { JobRunner } from "./jobs/runner.ts";
import { JobStore } from "./jobs/store.ts";
import { createAgyCli } from "./models/agy-cli.ts";
import { createApiBackend, missingKey, testApiConnection } from "./models/api.ts";
import { API_LEDGER_PATH, ApiLedger } from "./models/api-ledger.ts";
import { createClaudeCli, estimateClaudeCall, type Backend } from "./models/claude-cli.ts";
import { Ledger, LEDGER_PATH, TRIAL_CAP } from "./models/ledger.ts";
import { isPeak, MICRO } from "./models/pricing.ts";
import { createScripted, scriptedAnswer } from "./models/scripted.ts";
import { Queries } from "./queries.ts";
import { verifySkills } from "./skills/manifest.ts";
import { loadSkillPacks } from "./skills/packs.ts";
import { Store } from "./store.ts";

const [dataDir, skillsDir] = process.argv.slice(2);
if (!dataDir || !skillsDir) throw new Error("engine needs <dataDir> <skillsDir>");
const send = (message: EngineMessage) => process.parentPort.postMessage(message);

const writer = openWriter(join(dataDir, "arc.db"));
const reader = openReader(join(dataDir, "arc.db"));
// The script costs nothing and gets its own ledger. Real calls always use the one shared ledger,
// even with a temporary data directory, so the cap cannot be sidestepped.
const scripted = process.env.ARC_NEXT_SCRIPTED !== undefined;
const ledger = new Ledger(scripted ? join(dataDir, "quota-scripted.db") : LEDGER_PATH);
const apiLedger = new ApiLedger(scripted ? join(dataDir, "api-spend-scripted.db") : API_LEDGER_PATH);

// The engine knows which keys exist. The key itself is fetched for one call and kept nowhere.
let saved: KeyStatus = { deepseek: false, gemini: false };
const waiting = new Map<number, { resolve: (key: string | null) => void; reject: (error: Error) => void }>();
let nextKey = 1;
const askKey = (provider: ApiProvider, signal?: AbortSignal) => new Promise<string | null>((resolve, reject) => {
  const id = nextKey++;
  const done = () => { waiting.delete(id); signal?.removeEventListener("abort", stop); };
  const stop = () => { done(); reject(new Error("已取消")); };
  waiting.set(id, { resolve: (key) => { done(); resolve(key); }, reject: (error) => { done(); reject(error); } });
  signal?.addEventListener("abort", stop, { once: true });
  send({ keyRequest: id, provider });
});

const skills = verifySkills(skillsDir);
const problems = findInconsistencies(writer);
for (const problem of problems) console.error("[arc-next] 一致性检查：", problem);

/** Prove the guard works in this very runtime: an unconfirmed commit must be refused. Always rolled back. */
function guardsActive(): boolean {
  writer.exec("BEGIN IMMEDIATE");
  try {
    writer.exec("INSERT INTO books (id,title) VALUES ('__probe','probe')");
    writer.exec(`INSERT INTO proposals (id,book_id,kind,source,base_revision,status,content,content_hash) VALUES ('__probe','__probe','change','model',0,'draft','{}','${"0".repeat(64)}')`);
    try { writer.exec("INSERT INTO commits (book_id,revision,proposal_id) VALUES ('__probe',1,'__probe')"); return false; }
    catch (error) { if (!(error as Error).message.includes("ARC_NOT_CONFIRMED")) return false; }
    try { reader.exec("CREATE TABLE __probe(x)"); return false; } catch { return true; }
  } finally { if (writer.isTransaction) writer.exec("ROLLBACK"); }
}
const guards = guardsActive();
const { v: sqlite } = reader.prepare("SELECT sqlite_version() v").get() as { v: string };
const status = (): Output<"engine.status"> => ({ schemaVersion: SCHEMA_VERSION, sqlite, node: process.versions.node, skills, guardsActive: guards, problems, quota: { used: ledger.used(), cap: TRIAL_CAP, today: ledger.today() },
  apiSpend: { todayCny: apiLedger.today() / MICRO, totalCny: apiLedger.total() / MICRO, peak: isPeak(new Date()) }, scripted });

const emit = (event: ChangeEvent) => send({ event });
const store = new Store(writer, { beforeCommit: () => { backup(writer, join(dataDir, "backups")); }, emit });
const jobs = new JobStore(writer, store, emit);
const reads = new Queries(reader), packs = loadSkillPacks(skillsDir), hasKey = (provider: ApiProvider) => saved[provider];
const backend = ({ backend, effort }: StageChoice, { limits, api }: Settings): Backend => {
  ledger.dayLimit = limits.day;
  apiLedger.dayLimitMicro = Math.round(api.dayCny * MICRO);
  if (scripted) return createScripted({ ledger, delayMs: Number(process.env.ARC_NEXT_SCRIPTED) || 0 });
  if (BACKENDS[backend].billing === "api") return createApiBackend({ model: backend, effort, ledger: apiLedger, cnyPerUsd: api.cnyPerUsd, key: askKey });
  return backend === "agy" ? createAgyCli({ ledger, effort }) : { name: "claude", call: createClaudeCli({ ledger, effort }), estimate: estimateClaudeCall };
};
const runner = new JobRunner({ jobs, reads, skills: packs, hasKey, backend });
const rehearsal = new Ledger(":memory:", Number.MAX_SAFE_INTEGER);
const evalStore = new EvalStore(writer), evalRunner = new EvalRunner({ store: evalStore, reads, skills: packs, scripted, hasKey, emit,
  // Rehearsals are free and must not eat the scripted ledger that the limit tests use.
  backend: scripted ? () => createScripted({ ledger: rehearsal, answer: (r) => scriptedEval(r) ?? scriptedAnswer(r) }) : backend });
// Never resumes by itself: continuing costs quota, so the author decides.
if (!problems.length) { jobs.recover(); evalStore.recover(); }
const command = createCommands(store, { caller: "author", jobs: { store: jobs, runner }, evals: { store: evalStore, runner: evalRunner, scripted, emit, cases: { casesHash: CASES_HASH, cases: CASES.map(({ id, title, group, stage }) => ({ id, title, group, stage })) } }, status });

process.parentPort.on("message", ({ data }: { data: EngineRequest | KeyMessage | { shutdown: true } }) => {
  if ("keys" in data) { saved = data.keys; return; }
  if ("keyReply" in data) { const w = waiting.get(data.keyReply); if (data.error) w?.reject(new Error(data.error)); else w?.resolve(data.key); return; }
  if ("shutdown" in data) {
    evalRunner.stop(); runner.shutdown(); // signals the CLI process groups; the next start marks the jobs as interrupted
    reader.close(); writer.close(); ledger.close(); apiLedger.close();
    process.exit(0);
  }
  if (data.method === "keys.test") {
    const parsed = requests["keys.test"].input.safeParse(data.input);
    if (!parsed.success) {
      send({ id: data.id, ok: false, error: { code: "INVALID", message: "输入不合格", details: { problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) } } });
      return;
    }
    const { provider } = parsed.data;
    void (async () => {
      try {
        const result = scripted
          ? saved[provider]
            ? { provider, ok: true, checkedAt: new Date().toISOString(), latencyMs: 1, balance: null, costCny: 0, errorKind: null, message: "连接正常（脚本模式，未发起真实网络请求）" }
            : { provider, ok: false, checkedAt: new Date().toISOString(), latencyMs: 0, balance: null, costCny: 0, errorKind: "invalid_key" as const, message: missingKey([provider]) }
          : await testApiConnection({ provider, ledger: apiLedger, cnyPerUsd: reads.settings().api.cnyPerUsd, key: askKey });
        emit({ topic: "engine" });
        send({ id: data.id, ok: true, value: requests["keys.test"].output.parse(result) });
      } catch (error) { send({ id: data.id, ok: false, error: toFailure(error) }); }
    })();
    return;
  }
  try {
    // A damaged database stays readable, but nothing may build on it.
    if (problems.length && requests[data.method].level !== "read") throw new Error("启动检查发现数据不一致，已停止写入");
    send({ id: data.id, ok: true, value: command(data.method, data.input) });
  } catch (error) { send({ id: data.id, ok: false, error: toFailure(error) }); }
});
send({ ready: true });

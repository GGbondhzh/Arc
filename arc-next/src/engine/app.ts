import { join } from "node:path";
import type { ApiProvider } from "../shared/domain.ts";
import { requests, type ChangeEvent, type EngineMethod, type KeyStatus, type KeyTestResult, type Method, type Output, type Result } from "../shared/ipc.ts";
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
import { MarketService } from "./market/service.ts";
import { MarketStore } from "./market/store.ts";
import type { Fetch } from "./market/page.ts";
import { WorkService } from "./works/service.ts";
import { WorkStore } from "./works/store.ts";
import { missingKey, testApiConnection } from "./models/api.ts";
import { API_LEDGER_PATH, ApiLedger } from "./models/api-ledger.ts";
import { Ledger, LEDGER_PATH, TRIAL_CAP } from "./models/ledger.ts";
import { isPeak, MICRO } from "./models/pricing.ts";
import { backendResolver, type KeyFetch } from "./models/registry.ts";
import { createScripted, scriptedAnswer } from "./models/scripted.ts";
import { Queries } from "./queries.ts";
import { verifySkills } from "./skills/manifest.ts";
import { loadSkillPacks } from "./skills/packs.ts";
import { Store } from "./store.ts";

export interface EngineOptions {
  dataDir: string;
  skillsDir: string;
  scriptedDelayMs: number | null;
  emit: (event: ChangeEvent) => void;
  key: KeyFetch;
  fetch?: Fetch;
}

export interface Engine {
  dispatch(method: Method, input: unknown): Promise<Result<unknown>>;
  setKeys(keys: KeyStatus): void;
  shutdown(): void;
}

function guardsActive(writer: ReturnType<typeof openWriter>, reader: ReturnType<typeof openReader>): boolean {
  writer.exec("BEGIN IMMEDIATE");
  try {
    writer.exec("INSERT INTO books (id,title) VALUES ('__probe','probe')");
    writer.exec(`INSERT INTO proposals (id,book_id,kind,source,base_revision,status,content,content_hash) VALUES ('__probe','__probe','change','model',0,'draft','{}','${"0".repeat(64)}')`);
    try { writer.exec("INSERT INTO commits (book_id,revision,proposal_id) VALUES ('__probe',1,'__probe')"); return false; }
    catch (error) { if (!(error as Error).message.includes("ARC_NOT_CONFIRMED")) return false; }
    try { reader.exec("CREATE TABLE __probe(x)"); return false; } catch { return true; }
  } finally { if (writer.isTransaction) writer.exec("ROLLBACK"); }
}

export function createEngine({ dataDir, skillsDir, scriptedDelayMs, emit, key, fetch: fetcher = (url, init) => fetch(url, init) }: EngineOptions): Engine {
  const scripted = scriptedDelayMs !== null;
  const writer = openWriter(join(dataDir, "arc.db"));
  const reader = openReader(join(dataDir, "arc.db"));
  const ledger = new Ledger(scripted ? join(dataDir, "quota-scripted.db") : LEDGER_PATH);
  const apiLedger = new ApiLedger(scripted ? join(dataDir, "api-spend-scripted.db") : API_LEDGER_PATH);
  let saved: KeyStatus = { deepseek: false, gemini: false };
  const hasKey = (provider: ApiProvider) => saved[provider];

  const skills = verifySkills(skillsDir);
  const problems = findInconsistencies(writer);
  for (const problem of problems) console.error("[arc-next] 一致性检查：", problem);
  const guards = guardsActive(writer, reader);
  const { v: sqlite } = reader.prepare("SELECT sqlite_version() v").get() as { v: string };
  const status = (): Output<"engine.status"> => ({
    schemaVersion: SCHEMA_VERSION, sqlite, node: process.versions.node, skills, guardsActive: guards, problems,
    quota: { used: ledger.used(), cap: TRIAL_CAP, today: ledger.today() },
    apiSpend: { todayCny: apiLedger.today() / MICRO, totalCny: apiLedger.total() / MICRO, peak: isPeak(new Date()) }, scripted,
  });

  const store = new Store(writer, { beforeCommit: () => { backup(writer, join(dataDir, "backups")); }, emit });
  const jobs = new JobStore(writer, store, emit);
  const reads = new Queries(reader), packs = loadSkillPacks(skillsDir);
  const backend = backendResolver({ ledger, apiLedger, key }, { scriptedDelayMs });
  const runner = new JobRunner({ jobs, reads, skills: packs, hasKey, backend });
  const rehearsal = new Ledger(":memory:", Number.MAX_SAFE_INTEGER);
  const evalStore = new EvalStore(writer);
  const evalRunner = new EvalRunner({ store: evalStore, reads, skills: packs, scripted, hasKey, emit,
    backend: scripted ? () => createScripted({ ledger: rehearsal, answer: (r) => scriptedEval(r) ?? scriptedAnswer(r) }) : backend });
  if (!problems.length) { jobs.recover(); evalStore.recover(); }
  const works = new WorkService({ works: new WorkStore(writer, emit), store, reads, skill: () => packs.zh.works, backend, hasKey });
  const market = new MarketService({ market: new MarketStore(writer, emit), store, reads, skill: () => packs.zh.market, fetch: fetcher, backend, hasKey, emit });

  const testKey = async (provider: ApiProvider): Promise<KeyTestResult> => {
    const result = scripted
      ? saved[provider]
        ? { provider, ok: true, checkedAt: new Date().toISOString(), latencyMs: 1, balance: null, costCny: 0, errorKind: null, message: "连接正常（脚本模式，未发起真实网络请求）" }
        : { provider, ok: false, checkedAt: new Date().toISOString(), latencyMs: 0, balance: null, costCny: 0, errorKind: "invalid_key" as const, message: missingKey([provider]) }
      : await testApiConnection({ provider, ledger: apiLedger, cnyPerUsd: reads.settings().api.cnyPerUsd, key });
    emit({ topic: "engine" });
    return result;
  };

  const command = createCommands(store, {
    caller: "author", reads, status,
    jobs: { store: jobs, runner },
    evals: { store: evalStore, runner: evalRunner, scripted, emit, cases: { casesHash: CASES_HASH, cases: CASES.map(({ id, title, group, stage }) => ({ id, title, group, stage })) } },
    keys: { test: testKey },
    market,
    works,
    blockWrites: () => (problems.length ? "启动检查发现数据不一致，已停止写入" : null),
  });

  return {
    async dispatch(method, input) {
      try {
        if (requests[method].host !== "engine") throw new Error(`${method} 不由引擎处理`);
        return { ok: true, value: await command(method as EngineMethod, input) };
      } catch (error) { return { ok: false, error: toFailure(error) }; }
    },
    setKeys(keys) { saved = keys; },
    shutdown() {
      evalRunner.stop(); runner.shutdown();
      reader.close(); writer.close(); ledger.close(); apiLedger.close();
    },
  };
}

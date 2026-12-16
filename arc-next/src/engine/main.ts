import { join } from "node:path";
import { requests, type EngineMessage, type EngineRequest, type Output } from "../shared/ipc.ts";
import { createCommands } from "./commands.ts";
import { findInconsistencies } from "./consistency.ts";
import { backup } from "./db/backup.ts";
import { openReader, openWriter } from "./db/open.ts";
import { SCHEMA_VERSION } from "./db/schema.ts";
import { toFailure } from "./errors.ts";
import { Ledger, TRIAL_CAP } from "./models/ledger.ts";
import { verifySkills } from "./skills/manifest.ts";
import { Store } from "./store.ts";

const [dataDir, skillsDir] = process.argv.slice(2);
if (!dataDir || !skillsDir) throw new Error("engine needs <dataDir> <skillsDir>");
const send = (message: EngineMessage) => process.parentPort.postMessage(message);

const writer = openWriter(join(dataDir, "arc.db"));
const reader = openReader(join(dataDir, "arc.db"));
const ledger = new Ledger(join(dataDir, "quota.db"));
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
const status = (): Output<"engine.status"> => ({ schemaVersion: SCHEMA_VERSION, sqlite, node: process.versions.node, skills, guardsActive: guards, problems, quota: { used: ledger.used(), cap: TRIAL_CAP } });

const store = new Store(writer, { beforeCommit: () => { backup(writer, join(dataDir, "backups")); }, emit: (event) => send({ event }) });
const command = createCommands(store, { caller: "author", status });

process.parentPort.on("message", ({ data }: { data: EngineRequest | { shutdown: true } }) => {
  if ("shutdown" in data) {
    reader.close(); writer.close(); ledger.close();
    process.exit(0);
  }
  try {
    // A damaged database stays readable, but nothing may build on it.
    if (problems.length && requests[data.method].level !== "read") throw new Error("启动检查发现数据不一致，已停止写入");
    send({ id: data.id, ok: true, value: command(data.method, data.input) });
  } catch (error) { send({ id: data.id, ok: false, error: toFailure(error) }); }
});
send({ ready: true });

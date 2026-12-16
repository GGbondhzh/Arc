import { join } from "node:path";
import { requests, type EngineMessage, type EngineRequest, type Output } from "../shared/ipc.ts";
import { openReader, openWriter } from "./db/open.ts";
import { SCHEMA_VERSION } from "./db/schema.ts";
import { Ledger, TRIAL_CAP } from "./models/ledger.ts";
import { verifySkills } from "./skills/manifest.ts";

const [dataDir, skillsDir] = process.argv.slice(2);
if (!dataDir || !skillsDir) throw new Error("engine needs <dataDir> <skillsDir>");

const writer = openWriter(join(dataDir, "arc.db"));
const reader = openReader(join(dataDir, "arc.db"));
const ledger = new Ledger(join(dataDir, "quota.db"));
const skills = verifySkills(skillsDir);

/** Prove the guard works in this very runtime: an unconfirmed commit must be refused. Rolled back either way. */
function guardsActive(): boolean {
  writer.exec("BEGIN IMMEDIATE");
  try {
    writer.exec("INSERT INTO books (id,title) VALUES ('__probe','probe')");
    writer.exec(`INSERT INTO proposals (id,book_id,base_revision,status,content,content_hash) VALUES ('__probe','__probe',0,'draft','{}','${"0".repeat(64)}')`);
    try { writer.exec("INSERT INTO commits (book_id,revision,proposal_id) VALUES ('__probe',1,'__probe')"); return false; }
    catch (error) { if (!(error as Error).message.includes("ARC_NOT_CONFIRMED")) return false; }
    try { reader.exec("CREATE TABLE __probe(x)"); return false; } catch { return true; }
  } finally { if (writer.isTransaction) writer.exec("ROLLBACK"); }
}

function status(): Output<"engine.status"> {
  const { v } = reader.prepare("SELECT sqlite_version() v").get() as { v: string };
  return { schemaVersion: SCHEMA_VERSION, sqlite: v, node: process.versions.node, skills, guardsActive: guardsActive(), problems: [], quota: { used: ledger.used(), cap: TRIAL_CAP } };
}

process.parentPort.on("message", ({ data }: { data: EngineRequest | { shutdown: true } }) => {
  if ("shutdown" in data) {
    reader.close(); writer.close(); ledger.close();
    process.exit(0);
  }
  let reply: EngineMessage;
  try {
    requests[data.method].input.parse(data.input);
    if (data.method !== "engine.status") throw new Error("R1 引擎尚未接入");
    reply = { id: data.id, ok: true, value: status() };
  } catch (error) { reply = { id: data.id, ok: false, error: { code: "INTERNAL", message: (error as Error).message } }; }
  process.parentPort.postMessage(reply);
});
process.parentPort.postMessage({ ready: true });

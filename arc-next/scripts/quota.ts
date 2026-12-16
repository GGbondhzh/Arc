// node scripts/quota.ts                                   show usage
// node scripts/quota.ts record <backend> <purpose> <input> <output> [cacheWrite] [cacheRead]
import { Ledger, TRIAL_CAP } from "../src/engine/models/ledger.ts";

const ledger = new Ledger();
const [command, backend, purpose, ...numbers] = process.argv.slice(2);
if (command === "record") {
  const [input, output, cacheWrite = 0, cacheRead = 0] = numbers.map(Number);
  if (!backend || !purpose || ![input, output, cacheWrite, cacheRead].every((n) => Number.isSafeInteger(n) && n! >= 0)) throw new Error("usage: record <backend> <purpose> <input> <output> [cacheWrite] [cacheRead]");
  ledger.record(backend, purpose, { input: input!, output: output!, cacheWrite, cacheRead });
}
console.table(ledger.summary());
console.log(`已计 ${ledger.used()} / ${TRIAL_CAP}，剩余 ${ledger.remaining()}`);
ledger.close();

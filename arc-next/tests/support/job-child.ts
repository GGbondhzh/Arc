// Writes chapter 2 (the one that needs a revision) and SIGKILLs itself at the Nth point.
// A point is every write statement, and the moment after each request has gone out but before its answer.
// argv: <db> <killAt> <file that counts requests actually sent>
import { appendFileSync, writeSync } from "node:fs";
import { instrument } from "./instrument.ts";
import { CHAPTER, engine } from "./jobs.ts";

const [path = "", killAtText = "0", sentFile = ""] = process.argv.slice(2);
const killAt = Number(killAtText);
let points = 0;
const point = () => { if (++points === killAt) process.kill(process.pid, "SIGKILL"); };
const e = engine(path, { wrap: (db) => instrument(db, point), onSend: (r) => { appendFileSync(sentFile, `${r.purpose}\n`); point(); } });
await e.run(e.store.books()[0]!.id, CHAPTER);
point();
writeSync(1, String(points));
e.close();

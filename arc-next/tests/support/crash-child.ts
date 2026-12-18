import { writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { backup } from "../../src/engine/db/backup.ts";
import { openWriter } from "../../src/engine/db/open.ts";
import { Store } from "../../src/engine/store.ts";
import { instrument } from "./instrument.ts";
import { scenarios } from "./crash-scenarios.ts";

const [path = "", scenario = "", killAtText = "0", mode] = process.argv.slice(2);
const killAt = Number(killAtText);
let writes = 0;
const point = () => { if (++writes === killAt) process.kill(process.pid, "SIGKILL"); };

const db = openWriter(path);
const instrumented = instrument(db, point, (sql) => mode === "no-tx" && /^(BEGIN|COMMIT|ROLLBACK)/.test(sql));
scenarios[scenario]!.run(new Store(instrumented, { beforeCommit: () => { backup(instrumented, join(dirname(path), "backups")); } }));
point();
writeSync(1, String(writes));
db.close();

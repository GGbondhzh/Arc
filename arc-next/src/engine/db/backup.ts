import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

/** Snapshot before trusted facts change. Written under a temporary name first, so a crash never leaves a half backup that looks real. */
export function backup(db: DatabaseSync, dir: string, keep = 10): string {
  mkdirSync(dir, { recursive: true });
  // SQLite may leave "….tmp-journal" next to the ".tmp" when killed.
  for (const name of readdirSync(dir)) if (name.includes(".db.tmp")) rmSync(join(dir, name), { force: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  let path = join(dir, `arc-${stamp}.db`);
  for (let n = 1; existsSync(path); n++) path = join(dir, `arc-${stamp}-${n}.db`);
  db.prepare("VACUUM INTO ?").run(`${path}.tmp`);
  renameSync(`${path}.tmp`, path);
  const old = readdirSync(dir).filter((n) => /^arc-.*\.db$/.test(n)).sort().slice(0, -keep);
  for (const name of old) rmSync(join(dir, name), { force: true });
  return path;
}

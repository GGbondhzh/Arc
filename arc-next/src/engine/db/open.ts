import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_VERSION } from "./schema.ts";

export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

/** The only writer. Held by the engine's repository layer, never handed to a model step. */
export function openWriter(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 5000, enableForeignKeyConstraints: true });
  try {
    // recursive_triggers: otherwise INSERT OR REPLACE deletes rows without firing delete triggers.
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA recursive_triggers = ON;");
    // macOS: fsync alone may leave data in the drive cache; fullfsync asks the drive to flush it.
    db.exec("PRAGMA fullfsync = ON; PRAGMA checkpoint_fullfsync = ON;");
    tx(db, () => {
      const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
      if (version > SCHEMA_VERSION) throw new Error(`ARC_SCHEMA_TOO_NEW: ${version}`);
      if (version === 1) throw new Error(`ARC_SCHEMA_OLD: ${version}（R0 开发期数据库，没有用户数据，请删除后重建）`);
      if (version === 0) db.exec(SCHEMA);
      if (version < 3) db.exec(SCHEMA_V3);
      if (version < 4) db.exec(SCHEMA_V4);
      if (version < 5) db.exec(SCHEMA_V5);
      if (version < 6) db.exec(`${SCHEMA_V6}; PRAGMA user_version = ${SCHEMA_VERSION};`);
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Read-only connection for model steps and verifiers. */
export function openReader(path: string): DatabaseSync {
  return new DatabaseSync(path, { readOnly: true, timeout: 5000 });
}

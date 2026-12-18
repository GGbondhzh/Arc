import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V7, SCHEMA_V8, SCHEMA_V9, SCHEMA_VERSION } from "./schema.ts";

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

export function openWriter(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 5000, enableForeignKeyConstraints: true });
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA recursive_triggers = ON;");
    db.exec("PRAGMA fullfsync = ON; PRAGMA checkpoint_fullfsync = ON;");
    const { user_version: before } = db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (before < 7) db.exec("PRAGMA foreign_keys = OFF");
    tx(db, () => {
      const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
      if (version > SCHEMA_VERSION) throw new Error(`ARC_SCHEMA_TOO_NEW: ${version}`);
      if (version === 1) throw new Error(`ARC_SCHEMA_OLD: ${version}（R0 开发期数据库，没有用户数据，请删除后重建）`);
      if (version === 0) db.exec(SCHEMA);
      if (version < 3) db.exec(SCHEMA_V3);
      if (version < 4) db.exec(SCHEMA_V4);
      if (version < 5) db.exec(SCHEMA_V5);
      if (version < 6) db.exec(SCHEMA_V6);
      if (version < 7) {
        db.exec(SCHEMA_V7);
        if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("ARC_MIGRATION_BROKE_REFERENCES");
      }
      if (version < 8) db.exec(SCHEMA_V8);
      if (version < 9) db.exec(SCHEMA_V9);
      if (version < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    });
    db.exec("PRAGMA foreign_keys = ON");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function openReader(path: string): DatabaseSync {
  return new DatabaseSync(path, { readOnly: true, timeout: 5000 });
}

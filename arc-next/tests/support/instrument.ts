import type { DatabaseSync } from "node:sqlite";

/** Calls `point` just before every write statement; `skip` can swallow a statement (used to prove the tests notice missing transactions). */
export function instrument(db: DatabaseSync, point: () => void, skip: (sql: string) => boolean = () => false): DatabaseSync {
  const bound = (target: object, key: string | symbol) => { const v = Reflect.get(target, key, target) as unknown; return typeof v === "function" ? v.bind(target) as unknown : v; };
  return new Proxy(db, {
    get(target, key) {
      if (key === "exec") return (sql: string) => { point(); if (!skip(sql)) target.exec(sql); };
      if (key === "prepare") return (sql: string) => new Proxy(target.prepare(sql), { get: (s, k) => (k === "run" ? (...args: never[]) => { point(); return s.run(...args); } : bound(s, k)) });
      return bound(target, key);
    },
  });
}

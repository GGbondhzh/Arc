import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openReader, openWriter, tx } from "../src/engine/db/open.ts";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
let dir: string, path: string, db: DatabaseSync;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "arc-next-db-"));
  path = join(dir, "arc.db");
  db = openWriter(path);
  db.exec("INSERT INTO books (id, title) VALUES ('b','书'), ('other','另一本')");
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

function draft(id: string, base = 0, content = `{"id":"${id}"}`) {
  db.prepare("INSERT INTO proposals (id, book_id, kind, source, base_revision, status, content, content_hash) VALUES (?,'b','change','author',?,'draft',?,?)").run(id, base, content, hash(content));
}
const status = (id: string, s: string) => db.prepare("UPDATE proposals SET status = ? WHERE id = ?").run(s, id);
const confirm = (id: string) => db.prepare("UPDATE proposals SET status='confirmed', confirmed_by='author', confirmed_hash=content_hash WHERE id=?").run(id);
const commit = (id: string, revision: number, book = "b") => Number(db.prepare("INSERT INTO commits (book_id, revision, proposal_id) VALUES (?,?,?)").run(book, revision, id).lastInsertRowid);
const fact = (commitId: number, version = 1, book = "b") => db.prepare("INSERT INTO entity_versions VALUES (?,'character','linjin',?,?,'{}')").run(book, version, commitId);
function ready(id: string, base = 0) { draft(id, base); status(id, "verified"); status(id, "awaiting_author"); }
function commitFact(id: string, revision: number, version = 1) {
  ready(id, revision - 1);
  tx(db, () => { confirm(id); const c = commit(id, revision); fact(c, version); status(id, "committed"); });
}
const count = (table: string) => (db.prepare(`SELECT count(*) n FROM ${table}`).get() as { n: number }).n;

describe("no fact without author confirmation", () => {
  it("accepts the confirmed path", () => {
    commitFact("p1", 1);
    commitFact("p2", 2, 2);
    expect(count("entity_versions")).toBe(2);
  });

  it.each(["draft", "verified", "awaiting_author", "rejected"])("refuses a commit while the proposal is %s", (target) => {
    draft("p1");
    if (target !== "draft") { status("p1", target === "rejected" ? "rejected" : "verified"); }
    if (target === "awaiting_author") status("p1", target);
    expect(() => commit("p1", 1)).toThrow("ARC_NOT_CONFIRMED");
  });

  it("refuses facts with no commit, another book's commit, or a commit already closed", () => {
    expect(() => fact(99)).toThrow("ARC_NOT_CONFIRMED");
    commitFact("p1", 1);
    expect(() => fact(1, 2)).toThrow("ARC_NOT_CONFIRMED");
    ready("p2", 1); confirm("p2");
    const c = commit("p2", 2);
    expect(() => fact(c, 1, "other")).toThrow("ARC_NOT_CONFIRMED");
    expect(() => commit("p2", 1, "other")).toThrow(/ARC_|UNIQUE/);
  });

  it("refuses forged starts, skipped steps, non-author and wrong-hash confirmations", () => {
    expect(() => db.prepare("INSERT INTO proposals (id,book_id,kind,source,base_revision,status,content,content_hash,confirmed_by,confirmed_hash) VALUES ('x','b','change','author',0,'confirmed','{}',?,'author',?)").run(hash("{}"), hash("{}"))).toThrow("ARC_PROPOSAL_MUST_START_AS_DRAFT");
    draft("p1");
    expect(() => confirm("p1")).toThrow("ARC_ILLEGAL_TRANSITION");
    status("p1", "verified"); status("p1", "awaiting_author");
    expect(() => db.exec("UPDATE proposals SET status='confirmed', confirmed_by='model', confirmed_hash=content_hash WHERE id='p1'")).toThrow("ARC_CONFIRMATION_INVALID");
    expect(() => db.prepare("UPDATE proposals SET status='confirmed', confirmed_by='author', confirmed_hash=? WHERE id='p1'").run(hash("something else"))).toThrow("ARC_CONFIRMATION_INVALID");
    expect(() => status("p1", "confirmed")).toThrow("ARC_CONFIRMATION_INVALID");
  });

  it("freezes reviewed content and cannot mark committed without a commit", () => {
    ready("p1");
    expect(() => db.prepare("UPDATE proposals SET content='{\"x\":1}', content_hash=? WHERE id='p1'").run(hash('{"x":1}'))).toThrow("ARC_PROPOSAL_FROZEN");
    confirm("p1");
    expect(() => status("p1", "committed")).toThrow("ARC_COMMIT_MISSING");
  });

  it("refuses stale proposals and revision or version gaps", () => {
    ready("late", 0);
    commitFact("p1", 1);
    confirm("late");
    expect(() => commit("late", 2)).toThrow("ARC_PROPOSAL_STALE");
    ready("p2", 1); confirm("p2");
    expect(() => commit("p2", 5)).toThrow("ARC_REVISION_GAP");
    const c = commit("p2", 2);
    expect(() => fact(c, 3)).toThrow("ARC_VERSION_GAP");
  });

  it("keeps history append-only, including INSERT OR REPLACE", () => {
    commitFact("p1", 1);
    for (const sql of [
      "UPDATE entity_versions SET body='{\"a\":1}'", "DELETE FROM entity_versions",
      "UPDATE commits SET revision=9", "DELETE FROM commits", "DELETE FROM proposals",
      "INSERT OR REPLACE INTO entity_versions VALUES ('b','character','linjin',1,1,'{\"a\":1}')",
      "INSERT OR REPLACE INTO commits (id, book_id, revision, proposal_id) VALUES (1,'b',1,'p1')",
      `INSERT OR REPLACE INTO proposals (id,book_id,kind,source,base_revision,status,content,content_hash) VALUES ('p1','b','change','author',0,'draft','{}','${hash("{}")}')`,
    ]) expect(() => db.exec(sql), sql).toThrow(/ARC_/);
    expect(db.prepare("SELECT body FROM entity_versions").get()).toEqual({ body: "{}" });
  });

  it("guards chapter text and author preferences the same way", () => {
    ready("p1");
    const c = tx(db, () => { confirm("p1"); return commit("p1", 1); });
    const chapter = (origin: string, rev: number, commitId: number | null) => db.prepare("INSERT INTO chapter_revisions (book_id,number,rev,origin,commit_id,title,text) VALUES ('b',1,?,?,?,'t','x')").run(rev, origin, commitId);
    expect(() => chapter("author", 1, null)).toThrow("ARC_CHAPTER_MISSING");
    expect(() => chapter("undo", 1, c)).toThrow("ARC_NOT_CONFIRMED");
    expect(() => chapter("proposal", 2, c)).toThrow("ARC_VERSION_GAP");
    chapter("proposal", 1, c);
    status("p1", "committed");
    expect(() => chapter("proposal", 2, c)).toThrow("ARC_NOT_CONFIRMED");
    expect(() => db.exec("UPDATE chapter_revisions SET text='y'")).toThrow("ARC_APPEND_ONLY");

    const preference = (state: string) => db.prepare("INSERT INTO preferences (topic,rule,status,source,evidence) VALUES ('t','{}',?,'model','')").run(state);
    expect(() => preference("confirmed")).toThrow("ARC_PREFERENCE_MUST_START_AS_CANDIDATE");
    preference("candidate"); preference("candidate");
    expect(() => db.exec("UPDATE preferences SET status='confirmed' WHERE id=1")).toThrow("ARC_CONFIRMATION_INVALID");
    db.exec("UPDATE preferences SET status='confirmed', confirmed_by='author' WHERE id=1");
    expect(() => db.exec("UPDATE preferences SET status='confirmed', confirmed_by='author' WHERE id=2")).toThrow(/UNIQUE/);
    expect(() => db.exec("UPDATE preferences SET rule='{\"a\":1}' WHERE id=1")).toThrow("ARC_PREFERENCE_FROZEN");
  });

  it("cannot mark a proposal reverted without an undo commit", () => {
    commitFact("p1", 1);
    expect(() => status("p1", "reverted")).toThrow("ARC_UNDO_MISSING");
  });

  it("rolls the whole commit back when any part fails", () => {
    ready("p1");
    expect(() => tx(db, () => { confirm("p1"); const c = commit("p1", 1); fact(c); fact(c, 5); })).toThrow("ARC_VERSION_GAP");
    expect([count("commits"), count("entity_versions")]).toEqual([0, 0]);
    expect(db.prepare("SELECT status FROM proposals").get()).toEqual({ status: "awaiting_author" });
  });
});

describe("read-only connection for model steps", () => {
  it("sees committed data but cannot write, drop guards, attach its way in, or turn writing on", () => {
    commitFact("p1", 1);
    const reader = openReader(path);
    try {
      expect(reader.prepare("SELECT count(*) n FROM entity_versions").get()).toEqual({ n: 1 });
      reader.exec("PRAGMA query_only = OFF");
      for (const sql of ["INSERT INTO books (id,title) VALUES ('x','x')", "DROP TRIGGER entity_guard", "PRAGMA user_version = 9", "CREATE TABLE t(x)"]) {
        expect(() => reader.exec(sql), sql).toThrow(/readonly/);
      }
      reader.exec(`ATTACH '${path}' AS w`);
      expect(() => reader.exec("DELETE FROM w.books")).toThrow(/readonly/);
    } finally { reader.close(); }
  });

  it("does not see an uncommitted write", () => {
    const reader = openReader(path);
    db.exec("BEGIN IMMEDIATE; INSERT INTO books (id,title) VALUES ('tmp','x')");
    expect(reader.prepare("SELECT count(*) n FROM books").get()).toEqual({ n: 2 });
    db.exec("ROLLBACK");
    reader.close();
  });

  it("reopens an existing database without re-running the schema", () => {
    commitFact("p1", 1);
    db.close();
    db = openWriter(path);
    expect(count("entity_versions")).toBe(1);
  });
});

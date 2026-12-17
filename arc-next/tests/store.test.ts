import { mkdtempSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { authorize, createCommands } from "../src/engine/commands.ts";
import { findInconsistencies } from "../src/engine/consistency.ts";
import { backup } from "../src/engine/db/backup.ts";
import { openReader, openWriter } from "../src/engine/db/open.ts";
import { Queries } from "../src/engine/queries.ts";
import { Store } from "../src/engine/store.ts";
import type { Change } from "../src/shared/domain.ts";
import { requests, type ChangeEvent, type Method } from "../src/shared/ipc.ts";
import { chapter, character, commit, content, digest, item, secret } from "./support/world.ts";

let dir: string, db: DatabaseSync, store: Store, book: string, events: ChangeEvent[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "arc-next-store-"));
  db = openWriter(join(dir, "arc.db"));
  events = [];
  store = new Store(db, { emit: (e) => events.push(e) });
  book = store.createBook("烬火宗").id;
});
afterEach(() => {
  // Every scenario, including the failing ones, must leave a consistent database.
  try { expect(findInconsistencies(db)).toEqual([]); } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
const code = (fn: () => unknown) => { try { fn(); return "ok"; } catch (e) { return (e as { code: string }).code; } };
const propose = (...args: Parameters<typeof content>) => { const p = store.createProposal(book, content(...args), "model"); return { id: p.id, hash: store.proposalDetail(p.id).contentHash }; };
const ids = (revision?: number) => store.facts(book, revision).entities.map((e) => `${e.kind}/${e.id}@${e.version}`);

describe("trusted facts", () => {
  it("changes nothing until the author confirms, then commits facts and chapter together", () => {
    const p = propose([character("linjin", "林烬"), item("sword", "linjin")], chapter(1, "正文一"));
    expect([store.head(book), ids(), store.chapters(book)]).toEqual([0, [], []]);
    expect(store.confirm(p.id, p.hash)).toEqual({ revision: 1, repeated: false });
    expect(ids()).toEqual(["character/linjin@1", "item/sword@1"]);
    expect(store.chapter(book, 1).current).toMatchObject({ text: "正文一", rev: 1, origin: "proposal" });
    expect(store.commits(book)).toMatchObject([{ revision: 1, undoable: true, status: "committed" }]);
  });

  it("keeps every version and can look back", () => {
    commit(store, book, content([character("linjin", "林烬")]));
    commit(store, book, content([character("linjin", "林烬", 1, ["隐忍"])]));
    commit(store, book, content([{ kind: "character", id: "linjin", expectVersion: 2, body: null }]));
    expect([ids(1), ids(2), ids(3), ids(0)]).toEqual([["character/linjin@1"], ["character/linjin@2"], [], []]);
    expect(store.factHistory(book, "character", "linjin").map((v) => v.body === null)).toEqual([true, false, false]);
    // Re-creating continues the version line.
    expect(code(() => propose([character("linjin", "林烬")]))).toBe("INVALID");
    commit(store, book, content([character("linjin", "林烬", 3)]));
    expect(ids()).toEqual(["character/linjin@4"]);
  });

  it("keeps books apart", () => {
    const other = store.createBook("另一本").id;
    commit(store, book, content([character("linjin", "林烬")]));
    expect(store.facts(other)).toEqual({ revision: 0, entities: [] });
    expect(commit(store, other, content([character("linjin", "同名者")]))).toBe(1);
    expect(ids()).toEqual(["character/linjin@1"]);
  });

  it.each<[string, Change[], RegExp]>([
    ["nothing", [], /没有任何内容/],
    ["same entity twice", [secret("a"), secret("a")], /出现了两次/],
    ["unknown holder", [item("sword", "ghost")], /ghost 不存在/],
    ["unknown secret", [character("a", "甲"), { kind: "knowledge", id: "k", expectVersion: 0, body: { characterId: "a", secretId: "s", sinceChapter: 1 } }], /秘密 s 不存在/],
    ["removing something absent", [{ kind: "secret", id: "a", expectVersion: 0, body: null }], /无法删除/],
    ["hook due before planted", [{ kind: "hook", id: "h", expectVersion: 0, body: { description: "d", status: "open", plantedChapter: 5, dueByChapter: 3, note: "" } }], /早于埋设/],
    ["deferral without a reason", [{ kind: "hook", id: "h", expectVersion: 0, body: { description: "d", status: "deferred", plantedChapter: 1, dueByChapter: 3, note: " " } }], /写明理由/],
    ["fact ending before it starts", [{ kind: "fact", id: "f", expectVersion: 0, body: { subject: "a", predicate: "b", object: "c", fromChapter: 3, untilChapter: 2 } }], /早于生效/],
  ])("refuses a proposal with %s", (_, changes, message) => { expect(() => propose(changes)).toThrow(message); });

  it("refuses leaving dangling references, reopening a resolved hook, and no-op changes", () => {
    const hook = (status: "open" | "resolved", v: number): Change => ({ kind: "hook", id: "h", expectVersion: v, body: { description: "d", status, plantedChapter: 1, dueByChapter: 3, note: "" } });
    commit(store, book, content([character("linjin", "林烬"), item("sword", "linjin"), hook("resolved", 0)]));
    expect(() => propose([{ kind: "character", id: "linjin", expectVersion: 1, body: null }])).toThrow(/持有者 linjin 不存在/);
    expect(() => propose([hook("open", 1)])).toThrow(/不能从 resolved/);
    expect(() => propose([character("linjin", "林烬", 1)])).toThrow(/没有变化/);
    expect(() => propose([], chapter(3, "跳章"))).toThrow(/前面还缺第 1 章/);
  });
});

describe("proposal state machine", () => {
  it("commits once no matter how often confirm is sent", () => {
    const p = propose([secret("s")]);
    expect([1, 2, 3].map(() => store.confirm(p.id, p.hash))).toEqual([{ revision: 1, repeated: false }, { revision: 1, repeated: true }, { revision: 1, repeated: true }]);
    expect(store.head(book)).toBe(1);
  });

  it("binds confirmation to what the author saw", () => {
    const p = propose([secret("s")]);
    expect(code(() => store.confirm(p.id, "0".repeat(64)))).toBe("HASH_MISMATCH");
    expect(store.head(book)).toBe(0);
  });

  it("marks competing proposals stale, refreshes unaffected ones, refuses conflicting ones", () => {
    const first = propose([character("linjin", "林烬")]), free = propose([secret("s")]), clash = propose([character("linjin", "林晋")]);
    store.confirm(first.id, first.hash);
    expect(store.proposals(book).map((p) => p.status)).toEqual(["stale", "stale", "committed"]);
    expect(code(() => store.confirm(free.id, free.hash))).toBe("STALE");
    const fresh = store.refresh(free.id);
    expect(fresh).toMatchObject({ status: "awaiting_author", baseRevision: 1, source: "model" });
    expect(code(() => store.refresh(clash.id))).toBe("CONFLICT");
  });

  it("rejects for good, repeatably", () => {
    const p = propose([secret("s")]);
    expect(store.reject(p.id, "不合适")).toMatchObject({ status: "rejected", reason: "不合适" });
    expect(store.reject(p.id, "再来")).toMatchObject({ reason: "不合适" });
    expect(code(() => store.confirm(p.id, p.hash))).toBe("NOT_AWAITING");
  });

  it("shows a diff that stays true after later commits", () => {
    commit(store, book, content([character("linjin", "林烬")], chapter(1, "旧")));
    const p = propose([character("linjin", "林烬", 1, ["隐忍"])], chapter(1, "新", 1));
    store.confirm(p.id, p.hash);
    commit(store, book, content([character("linjin", "改名", 2)]));
    expect(store.proposalDetail(p.id)).toMatchObject({ chapterBefore: "旧", diff: [{ before: { name: "林烬", traits: [] }, after: { traits: ["隐忍"] } }] });
  });
});

describe("undo", () => {
  it("restores facts and chapter by appending, and can be repeated safely", () => {
    commit(store, book, content([character("linjin", "林烬")], chapter(1, "一稿")));
    commit(store, book, content([character("linjin", "林烬", 1, ["x"]), secret("s")], chapter(1, "二稿", 1)));
    expect(store.undo(book, 2)).toEqual({ revision: 3, repeated: false });
    expect(store.undo(book, 2)).toEqual({ revision: 3, repeated: true });
    expect(ids()).toEqual(["character/linjin@3"]);
    expect(store.facts(book).entities[0]!.body).toMatchObject({ traits: [] });
    expect(store.chapter(book, 1).current).toMatchObject({ text: "一稿", rev: 3, origin: "undo" });
    expect(ids(2)).toEqual(["character/linjin@2", "secret/s@1"]);
  });

  it("walks back like a stack to an empty book, then can move forward again", () => {
    commit(store, book, content([character("linjin", "林烬")], chapter(1, "一")));
    commit(store, book, content([item("sword", "linjin")], chapter(2, "二")));
    expect(code(() => store.undo(book, 1))).toBe("NOT_LATEST");
    store.undo(book, 2);
    expect(code(() => store.undo(book, 3))).toBe("NOT_LATEST");
    store.undo(book, 1);
    expect([ids(), store.chapters(book), store.undoable(book)]).toEqual([[], [], undefined]);
    commit(store, book, content([character("linjin", "林烬", 2)], chapter(1, "重来", 2)));
    expect(store.chapter(book, 1).current.text).toBe("重来");
  });

  it("is blocked when the author edited the chapter, and shows both texts", () => {
    commit(store, book, content([secret("s")], chapter(1, "模型稿")));
    store.editChapter(book, 1, 1, "第1章", "我改的");
    const before = digest(db);
    try { store.undo(book, 1); expect.unreachable(); } catch (e) { expect(e).toMatchObject({ code: "HUMAN_EDITED", details: { number: 1, committed: "模型稿", current: "我改的" } }); }
    expect(digest(db)).toBe(before);
  });

  it("still protects an author edit buried under a later, undone commit", () => {
    commit(store, book, content([], chapter(1, "模型稿")));
    store.editChapter(book, 1, 1, "第1章", "我改的");
    commit(store, book, content([], chapter(1, "模型再改", 2)));
    store.undo(book, 2);
    expect(store.chapter(book, 1).current).toMatchObject({ text: "我改的", origin: "undo" });
    expect(code(() => store.undo(book, 1))).toBe("HUMAN_EDITED");
    expect(store.chapter(book, 1).current.text).toBe("我改的");
  });
});

describe("author edits and preferences", () => {
  it("saves at once, refuses to overwrite a newer version, and expires proposals on that chapter", () => {
    commit(store, book, content([], chapter(1, "一")));
    const p = propose([], chapter(1, "模型改", 1));
    expect(store.editChapter(book, 1, 1, "第1章", "我改")).toMatchObject({ rev: 2, origin: "author" });
    expect(code(() => store.editChapter(book, 1, 1, "第1章", "旧窗口里的稿"))).toBe("STALE");
    expect(store.editChapter(book, 1, 1, "第1章", "我改").rev).toBe(2);
    expect(store.proposal(p.id).status).toBe("stale");
    expect(code(() => store.editChapter(book, 9, 1, "x", "x"))).toBe("NOT_FOUND");
  });

  it("suggests a word only after it is removed in three chapters, and never again once rejected", () => {
    commit(store, book, content([character("linjin", "林烬")]));
    const edit = (n: number) => {
      commit(store, book, content([], chapter(n, `林烬不禁叹气，第${n}回。`)));
      store.editChapter(book, n, 1, `第${n}章`, `他叹气，第${n}回。`);
    };
    edit(1); edit(2);
    expect(store.preferences()).toEqual([]);
    edit(3);
    // The character's name was removed just as often, but names are not style.
    expect(store.preferences()).toMatchObject([{ rule: { type: "avoid_word", word: "不禁" }, status: "candidate", source: "edits" }]);
    expect(store.promptPreferences(999).lines).toEqual([]);
    store.decidePreference(store.preferences()[0]!.id, "reject");
    edit(4);
    expect(store.preferences()).toHaveLength(1);
  });

  it("replaces a confirmed rule on the same topic and keeps the chain", () => {
    const a = store.addPreference({ type: "max_sentence", chars: 40 }), b = store.addPreference({ type: "max_sentence", chars: 30 });
    expect(b).toMatchObject({ status: "confirmed", supersedes: a.id });
    expect(store.addPreference({ type: "max_sentence", chars: 30 }).id).toBe(b.id);
    store.suggestPreference({ type: "style", topic: "对白", instruction: "少用感叹号" }, "模型建议");
    expect(store.promptPreferences(999)).toMatchObject({ lines: ["单句不超过 30 字"], omitted: 0 });
    const c = store.preferences()[0]!;
    expect(store.decidePreference(c.id, "confirm").status).toBe("confirmed");
    expect(store.decidePreference(c.id, "confirm").status).toBe("confirmed");
    expect(code(() => store.decidePreference(c.id, "reject"))).toBe("NOT_AWAITING");
    expect(store.promptPreferences(10)).toMatchObject({ lines: ["对白：少用感叹号"], omitted: 1 });
    // Preferences are author memory: no book's facts changed.
    expect(store.head(book)).toBe(0);
  });
});

describe("command levels", () => {
  const status = () => { throw new Error("unused"); };
  it("lets a step read and draft, and nothing else", () => {
    const refused = (Object.keys(requests) as Method[]).filter((m) => code(() => authorize("step", m)) === "FORBIDDEN");
    expect(refused).toEqual(["books.create", "proposals.refresh", "proposals.reject", "proposals.confirm", "commits.undo", "chapters.edit",
      "jobs.start", "jobs.resume", "jobs.stop", "jobs.discard", "references.save", "references.remove", "settings.set", "keys.set", "keys.remove", "keys.test", "preferences.add", "preferences.decide",
      "evals.run", "evals.replay", "evals.improve", "evals.stop", "tuning.decide", "tuning.rollback", "judge.add", "judge.label", "judge.run"]);
    const reader = openReader(join(dir, "arc.db"));
    const step = createCommands(store, { caller: "step", reads: new Queries(reader), status });
    const p = step("proposals.create", { bookId: book, content: content([secret("s")]) });
    expect(p).toMatchObject({ source: "model", status: "awaiting_author" });
    expect(code(() => step("proposals.confirm", { proposalId: p.id, contentHash: store.proposalDetail(p.id).contentHash }))).toBe("FORBIDDEN");
    expect(step("facts.list", { bookId: book }).entities).toEqual([]);
    reader.close();
  });

  it("validates input and every real output against the contract", () => {
    const author = createCommands(store, { caller: "author", status });
    expect(code(() => author("facts.list", { bookId: book, extra: 1 }))).toBe("INVALID");
    expect(code(() => author("facts.list", { bookId: "nope" }))).toBe("NOT_FOUND");
    commit(store, book, content([character("linjin", "林烬"), secret("s")], chapter(1, "一")));
    store.addPreference({ type: "max_sentence", chars: 40 });
    const p = propose([item("sword", "linjin")]);
    for (const [method, input] of [
      ["books.list", {}], ["facts.list", { bookId: book }], ["facts.history", { bookId: book, kind: "character", id: "linjin" }], ["proposals.list", { bookId: book }],
      ["proposals.get", { proposalId: p.id }], ["commits.list", { bookId: book }], ["chapters.list", { bookId: book }], ["chapters.get", { bookId: book, number: 1 }], ["preferences.list", {}],
    ] as const) expect(code(() => author(method, input)), method).toBe("ok");
  });

  it("announces what changed", () => {
    events.length = 0;
    commit(store, book, content([secret("s")]));
    expect(new Set(events.map((e) => e.topic))).toEqual(new Set(["proposals", "facts", "chapters", "books"]));
  });
});

describe("backup and consistency check", () => {
  it("keeps the newest ten complete backups and clears leftovers", () => {
    const dir2 = join(dir, "backups");
    const before = digest(db);
    for (let i = 0; i < 12; i++) backup(db, dir2);
    for (const left of [".tmp", ".tmp-journal"]) writeFileSync(join(dir2, `arc-2020.db${left}`), "half");
    backup(db, dir2);
    const files = readdirSync(dir2);
    expect(files).toHaveLength(10);
    const copy = openWriter(join(dir2, files.at(-1)!));
    expect([digest(copy), findInconsistencies(copy)]).toEqual([before, []]);
    copy.close();
  });

  it("finds tampering that bypassed the guards", () => {
    commit(store, book, content([secret("s"), character("linjin", "林烬")], chapter(1, "一")));
    db.close();
    for (const [sql, message] of [
      ["DROP TRIGGER entity_versions_no_update; UPDATE entity_versions SET body='{}' WHERE kind='secret'", /内容与提案不符/],
      ["DROP TRIGGER entity_versions_no_delete; DELETE FROM entity_versions WHERE kind='secret'", /缺失/],
      ["DROP TRIGGER entity_guard; INSERT INTO entity_versions VALUES ((SELECT id FROM books),'secret','fake',1,1,'{}')", /没有对应的提案/],
      ["DROP TRIGGER proposal_content_frozen; UPDATE proposals SET content='{\"title\":\"x\",\"changes\":[],\"chapter\":null}'", /哈希不符/],
      ["DROP TRIGGER proposal_transition; UPDATE proposals SET status='awaiting_author'", /已有提交记录/],
      ["DROP TRIGGER chapter_revisions_no_update; UPDATE chapter_revisions SET text='假'", /章节 .*不符/],
    ] as const) {
      const copy = join(dir, "tampered.db");
      rmSync(copy, { force: true });
      const source = new DatabaseSync(join(dir, "arc.db"));
      source.prepare("VACUUM INTO ?").run(copy); source.close();
      const bad = new DatabaseSync(copy);
      bad.exec(sql);
      expect(findInconsistencies(bad).join("\n"), sql).toMatch(message);
      bad.close();
    }
    db = openWriter(join(dir, "arc.db"));
  });
});

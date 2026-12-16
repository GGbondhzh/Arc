import type { Store } from "../../src/engine/store.ts";
import { chapter, character, commit, content, item, secret } from "./world.ts";

interface Scenario { prepare(store: Store): void; run(store: Store): unknown; /** Safe to send again after an unknown outcome. */ repeatable: boolean }
const book = (s: Store) => s.books()[0]!.id;
const seed = (s: Store) => {
  const b = s.createBook("烬火宗").id;
  commit(s, b, content([character("linjin", "林烬"), item("sword", "linjin")], chapter(1, "第一章正文，他不禁叹气。")));
  return b;
};
const newest = (s: Store) => s.proposals(book(s)).find((p) => p.title === "目标")!;
const confirmTarget = (s: Store) => { const { id } = newest(s); return s.confirm(id, s.proposalDetail(id).contentHash); };

export const scenarios: Record<string, Scenario> = {
  "create-book": { repeatable: false, prepare: () => {}, run: (s) => s.createBook("新书") },
  "create-proposal": { repeatable: false, prepare: (s) => { seed(s); }, run: (s) => s.createProposal(book(s), content([secret("s")], chapter(2, "二")), "model") },
  "confirm": {
    repeatable: true,
    prepare: (s) => {
      const b = seed(s);
      s.createProposal(b, content([secret("other")]), "model"); // must turn stale in the same transaction
      s.createProposal(b, content([character("linjin", "林烬", 1, ["隐忍"]), secret("s"), item("sword", null, 1)], chapter(2, "第二章正文"), "目标"), "model");
    },
    run: confirmTarget,
  },
  "confirm-rewrite-chapter": { repeatable: true, prepare: (s) => { s.createProposal(seed(s), content([], chapter(1, "重写", 1), "目标"), "model"); }, run: confirmTarget },
  "undo": {
    repeatable: true,
    prepare: (s) => { commit(s, seed(s), content([character("linjin", "林烬", 1, ["隐忍"]), secret("s")], chapter(1, "改稿", 1))); },
    run: (s) => s.undo(book(s), 2),
  },
  "undo-first": { repeatable: true, prepare: (s) => { seed(s); }, run: (s) => s.undo(book(s), 1) },
  "reject": { repeatable: true, prepare: (s) => { s.createProposal(seed(s), content([secret("s")], null, "目标"), "model"); }, run: (s) => s.reject(newest(s).id, "不合适") },
  "edit-chapter": {
    repeatable: true, // third removal of the same word, so this also inserts a preference candidate
    prepare: (s) => {
      const b = seed(s);
      for (const n of [1, 2, 3]) {
        if (n > 1) commit(s, b, content([], chapter(n, `第${n}回，他不禁叹气。`)));
        if (n < 3) s.editChapter(b, n, 1, `第${n}章`, `第${n}回，他叹气。`);
      }
      s.createProposal(b, content([], chapter(3, "模型再改", 1)), "model");
    },
    run: (s) => s.editChapter(book(s), 3, 1, "第3章", "第3回，他叹气。"),
  },
  "replace-preference": { repeatable: true, prepare: (s) => { s.addPreference({ type: "max_sentence", chars: 40 }); }, run: (s) => s.addPreference({ type: "max_sentence", chars: 30 }) },
  "decide-preference": { repeatable: true, prepare: (s) => { s.suggestPreference({ type: "avoid_word", word: "不禁" }, "x"); }, run: (s) => s.decidePreference(1, "confirm") },
};

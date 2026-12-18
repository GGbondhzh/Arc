import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Change } from "../src/shared/domain.ts";
import { assembleContext } from "../src/engine/context/assemble.ts";
import { openWriter } from "../src/engine/db/open.ts";
import { Store } from "../src/engine/store.ts";

const CHAPTERS = Number(process.argv[2] ?? 30), VOLUME = Number(process.argv[3] ?? 10), BUDGET = Number(process.argv[4] ?? 20000);
const dir = mkdtempSync(join(tmpdir(), "arc-fold-curve-")), db = openWriter(join(dir, "arc.db")), store = new Store(db);
const commit = (bookId: string, changes: Change[], chapter: { number: number; title: string; text: string; baseRev: number } | null = null) => {
  const { id } = store.createProposal(bookId, { title: "t", changes, chapter }, "author");
  store.confirm(id, store.proposalDetail(id).contentHash);
};
const v = (n: number) => `第${n}章`;

function grow(fold: boolean): Array<{ chapter: number; tokens: number; omitted: number; archived: number }> {
  const book = store.createBook(fold ? "折叠" : "不折叠").id, rows = [];
  commit(book, [
    { kind: "setting", id: "brief", expectVersion: 0, body: { title: "纲领", body: "当铺学徒在旧账里找到一桩命案。".repeat(8), keywords: [] } },
    { kind: "setting", id: "rules", expectVersion: 0, body: { title: "书规", body: "不写超自然。".repeat(10), keywords: [] } },
    ...Array.from({ length: Math.ceil(CHAPTERS / VOLUME) + 1 }, (_, i): Change => ({ kind: "setting", id: `volume-${i + 1}`, expectVersion: 0, body: { title: `第${i + 1}卷`, body: `第${i + 1}卷任务。`.repeat(10), keywords: [`第${i * VOLUME + 1}-${(i + 1) * VOLUME}章`] } })),
    { kind: "character", id: "hero", expectVersion: 0, body: { name: "沈当", traits: ["谨慎", "记性好"], notes: "当铺学徒" } },
  ]);
  for (let n = 1; n <= CHAPTERS; n++) {
    const changes: Change[] = [
      { kind: "character", id: `p${n}`, expectVersion: 0, body: { name: `客人${n}号`, traits: ["寡言"], notes: `${v(n)}来当东西` } },
      { kind: "item", id: `i${n}`, expectVersion: 0, body: { name: `当票${n}号`, holderId: `p${n}` } },
      { kind: "summary", id: `ch-${n}`, expectVersion: 0, body: { chapter: n, events: `${v(n)}，沈当收下客人${n}号的当票${n}号，${"账面对不上，".repeat(20)}`, changes: `沈当多知道了一件旧事。` } },
      ...[1, 2, 3, 4, 5].map((i): Change => ({ kind: "event", id: `e${n}-${i}`, expectVersion: 0, body: { day: n, chapter: n, description: `${v(n)}第${i}件事：${"柜台前来回问价，".repeat(6)}`, flashback: false } })),
      ...[1, 2, 3, 4, 5, 6].map((i): Change => ({ kind: "fact", id: `f${n}-${i}`, expectVersion: 0, body: { subject: "hero", predicate: `${v(n)}得知${i}`, object: `${"利息按月九厘，".repeat(5)}`, fromChapter: n, untilChapter: null } })),
    ];
    commit(book, changes, { number: n, title: v(n), text: `${v(n)}正文。沈当拨着算盘。${"雨落在门槛上。".repeat(300)}`, baseRev: 0 });
    if (fold && n % VOLUME === 0) commit(book, [{ kind: "summary", id: `volume-${n / VOLUME}`, expectVersion: 0, body: { chapter: n, events: `第${n / VOLUME}卷：沈当查清了${VOLUME}张当票背后的旧账，${"一环扣一环，".repeat(30)}`, changes: "卷末：掌柜起疑。" } }]);
    const p = assembleContext(store, { bookId: book, chapter: n + 1, budget: BUDGET, query: `沈当继续查第${n + 1}张当票` });
    rows.push({ chapter: n + 1, tokens: p.tokens, omitted: p.omitted.length, archived: p.archived });
  }
  return rows;
}

try {
  const plain = grow(false), folded = grow(true);
  console.log(`章\t不折叠：token / 未放入\t按卷折叠：token / 未放入 / 已收起`);
  for (let i = 0; i < plain.length; i++) console.log(`${plain[i]!.chapter}\t${plain[i]!.tokens} / ${plain[i]!.omitted}\t${folded[i]!.tokens} / ${folded[i]!.omitted} / ${folded[i]!.archived}`);
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}

// Commits and undoes as fast as it can until killed. Each line on stdout was acknowledged after its COMMIT.
import { writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { backup } from "../../src/engine/db/backup.ts";
import { openWriter } from "../../src/engine/db/open.ts";
import { Store } from "../../src/engine/store.ts";
import { chapter, commit, content, secret } from "./world.ts";

const path = process.argv[2]!;
const db = openWriter(path);
const store = new Store(db, { beforeCommit: () => { backup(db, join(dirname(path), "backups")); } });
const book = store.books()[0]!.id;
writeSync(1, "ready\n");
for (;;) {
  const head = store.head(book), chapterNow = store.chapterRow(book, 1);
  const revision = head % 4 === 3 && store.undoable(book) !== undefined ? store.undo(book, store.undoable(book)!).revision
    : commit(store, book, content([secret(`s-${head}-a`), secret(`s-${head}-b`)], chapter(1, `正文 ${head}`.repeat(300), chapterNow?.rev ?? 0)));
  writeSync(1, `${revision}\n`);
}

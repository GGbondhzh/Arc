import { DatabaseSync } from "node:sqlite";

/**
 * Full-text search over adjacent Chinese character pairs. SQLite's own trigram tokenizer cannot
 * find two-character names, which is most names. The index lives in memory and is rebuilt per use:
 * a hundred chapters take a fraction of a second, and it can never disagree with the text.
 */
export function bigrams(text: string): string[] {
  const out: string[] = [];
  for (const run of text.toLowerCase().match(/\p{Script=Han}+|[a-z0-9]+/gu) ?? []) {
    if (!/\p{Script=Han}/u.test(run) || run.length === 1) out.push(run);
    else for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
  }
  return out;
}

/** Indexes of matching documents, best first. */
export function fullText(docs: readonly string[], query: string, limit = 30): number[] {
  const terms = [...new Set(bigrams(query))].slice(0, 200);
  if (!terms.length || !docs.length) return [];
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE VIRTUAL TABLE d USING fts5(body, tokenize='unicode61'); BEGIN");
    const insert = db.prepare("INSERT INTO d (rowid, body) VALUES (?,?)");
    docs.forEach((text, i) => insert.run(i + 1, bigrams(text).join(" ")));
    db.exec("COMMIT");
    return (db.prepare("SELECT rowid id FROM d WHERE d MATCH ? ORDER BY bm25(d), rowid LIMIT ?").all(terms.map((t) => `"${t}"`).join(" OR "), limit) as { id: number }[]).map((r) => r.id - 1);
  } finally { db.close(); }
}

/** Reciprocal rank fusion: a document high on several lists beats one that tops a single list. */
export function fuse(lists: ReadonlyArray<readonly number[]>, k = 60): number[] {
  const score = new Map<number, number>();
  for (const list of lists) list.forEach((doc, rank) => score.set(doc, (score.get(doc) ?? 0) + 1 / (k + rank + 1)));
  return [...score].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([doc]) => doc);
}

/** Split at paragraph ends into pieces of roughly `size` characters. */
export function passages(text: string, size = 300): string[] {
  const out: string[] = [];
  let current = "";
  for (const line of text.split(/\n+/).map((l) => l.trim()).filter(Boolean)) {
    for (let rest = line; rest;) {
      const take = rest.slice(0, size * 2);
      rest = rest.slice(size * 2);
      if (current && current.length + take.length > size) { out.push(current); current = ""; }
      current += (current ? "\n" : "") + take;
    }
  }
  if (current) out.push(current);
  return out;
}

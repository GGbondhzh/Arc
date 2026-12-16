// Same layout for both versions, then A/B at random for each chapter. Prints no mapping and no per-version numbers.
// Usage: node trials/r3-blind.mjs <r3-blind dir>
import { randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2], sealed = join(root, "封存-揭晓前勿看"), mapFile = join(sealed, "mapping.json");
if (existsSync(mapFile)) throw new Error("mapping.json 已存在，不重新打乱");
const json = (...p) => JSON.parse(readFileSync(join(sealed, ...p), "utf8"));
const body = (t) => t.replace(/[「『]/g, "“").replace(/[」』]/g, "”").split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => (/^([-*＊※—_·]\s*)+$/.test(l) ? "＊＊＊" : l));
const title = (t) => t.replace(/^[#\s]+/, "").replace(/^第\s*[\d一二三四五六七八九十]+\s*章[：:\s]*/, "");
const count = (t) => t.replace(/\s/g, "").length, mapping = {}, stats = [];
for (const n of [1, 2, 3]) {
  const fresh = json("raw-new", `chapter-${n}.json`), old = json("raw-old", "works", "dead-pawn", "source", "arc", "proposals", `ch000${n}-p1.json`), trace = json("raw-old", "works", "dead-pawn", "source", "arc", "traces", `chapter-000${n}.json`);
  const arms = [
    { arm: "new", title: fresh.content.chapter.title, text: fresh.content.chapter.text, tokens: fresh.job.tokens },
    { arm: "old", title: old.title, text: old.text, tokens: trace.tokens.total },
  ];
  if (randomInt(2)) arms.reverse();
  arms.forEach((a, i) => {
    const id = `ch${n}-${"AB"[i]}`;
    mapping[id] = a.arm;
    stats.push(`| ${id} | ${a.arm} | ${count(a.text)} | ${a.tokens} |`);
    writeFileSync(join(root, "盲评稿", `${id}.md`), `# 第${"一二三"[n - 1]}章 ${title(a.title)}\n\n${body(a.text).join("\n\n")}\n`);
  });
}
writeFileSync(mapFile, `${JSON.stringify(mapping, null, 2)}\n`);
writeFileSync(join(sealed, "stats.md"), `| 稿件 | 版本 | 正文字数（不含空白） | token |\n|---|---|---|---|\n${stats.join("\n")}\n`);
console.log("已写入 6 篇盲评稿，映射已封存");

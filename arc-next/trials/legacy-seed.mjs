// Gives the old Arc (packages/) the same starting point: the book setup the new version built and confirmed.
// The old version cannot build a book itself. Usage: node trials/legacy-seed.mjs <foundation.json> <empty root>
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { arc, StateManager } from "../../packages/core/dist/index.js";

const [from, root] = process.argv.slice(2);
const brief = JSON.parse(await readFile(new URL("./r3-brief.json", import.meta.url), "utf8"));
const changes = JSON.parse(await readFile(from, "utf8")).content.changes;
const of = (kind) => changes.filter((c) => c.kind === kind);
const record = (list) => Object.fromEntries(list.map((x) => [x.id, { ...x, version: 1 }]));
// The old rule looks for these words in a character's mouth, so they must be specific to the secret.
const WORDS = {
  shifu_xiepiao: ["票是师父写的", "是我写的票"], shifu_tuiju: ["描清了赎期"], dingming: ["顶了他的名字", "顶了名"], jisheng: ["照着孩子的身高剪"],
  dangzhu: ["扣下账房的幼子"], guben_laili: ["侵吞的堤工款"], zhenzhang_mianpao: ["真账缝在棉袍"], furen_shenfen: ["我是孩子的娘"],
};
const directions = brief.directions.map((d, i) => `第 ${i + 1} 章：${d}`).join("\n");
const truth = {
  schemaVersion: 1, bookId: "dead-pawn", revision: 0, lastCommittedChapter: 0,
  characters: record(of("character").map((c) => ({ id: c.id, name: c.body.name, traits: [...c.body.traits, c.body.notes],
    knows: of("knowledge").filter((k) => k.body.characterId === c.id).map((k) => k.body.secretId), inventory: of("item").filter((i) => i.body.holderId === c.id).map((i) => i.body.name) }))),
  settings: record([
    ...of("setting").filter((s) => !/^volume-[2-9]/.test(s.id)).map((s) => ({ id: s.id, title: s.body.title, body: s.body.body, keywords: s.body.keywords })),
    { id: "author_direction", title: "作者对各章的方向", body: `每章约 ${brief.targetChars} 字。只按正在写的那一章对应的方向写，不要提前写后面的：\n${directions}`, keywords: [] },
  ]),
  secrets: record(of("secret").map((s) => ({ id: s.id, description: s.body.description, keywords: WORDS[s.id] ?? [s.body.description.slice(0, 12)] }))),
  hooks: record(of("hook").map((h) => ({ id: h.id, description: h.body.description, plantedChapter: 0, dueByChapter: h.body.dueByChapter ?? brief.chapters, status: "open" }))),
  timeline: [],
};
await mkdir(join(root, ".inkos"), { recursive: true });
await writeFile(join(root, "inkos.json"), JSON.stringify({ name: "r3-old", version: "0.1.0", notify: [], language: "zh" }));
await writeFile(join(root, ".inkos", "arc-model.json"), JSON.stringify({ backend: "claude-cli", model: "opus", effort: "medium" }));
const dir = new StateManager(root).bookDir("dead-pawn");
await mkdir(dir, { recursive: true });
await arc.initTruth(dir, truth);
console.log(dir);

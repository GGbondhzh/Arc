import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { workDirectory } from "../harness/work-store.js";
import { createInitialWorkManifestWrite } from "../harness/source-sync.js";
import { BookConfigSchema } from "../models/book.js";
import { ArcError, readTextFile } from "./hash.js";
import { arcPaths } from "./paths.js";
import { initTruth, loadTruth, StoryTruthSchema, type StoryTruth } from "./truth.js";
import { AuthorMemory } from "./author-memory.js";
import { ScriptedArcModel, type ScriptedChapter } from "./model.js";
import { decideChapter, runChapterJob } from "./chapter-job.js";
import { ProposalStore } from "./proposal.js";
import { loadChapterTrace } from "./trace.js";

/**
 * End-to-end demo with a scripted (fake) model — no API key, deterministic.
 *   ch1: first draft leaks a secret → audit blocks → model revises → author confirms → commit
 *   ch2: clean → confirm → commit → author reverts (allowed) → re-run → confirm → commit
 *   ch3: clean → confirm → commit → human edits the chapter → revert is blocked
 * Evidence lines go to `<workDir>/arc-demo-evidence.jsonl`.
 */

export interface DemoSummary {
  readonly workDir: string;
  readonly bookDir: string;
  readonly evidencePath: string;
  readonly chaptersCommitted: number[];
  readonly auditInterceptions: number;
  readonly revertSucceeded: boolean;
  readonly revertBlocked: boolean;
  readonly finalTruthRevision: number;
  readonly tokensByChapter: Record<number, number>;
}

function demoSeed(): StoryTruth {
  return StoryTruthSchema.parse({
    schemaVersion: 1, bookId: "ember-sect", revision: 0, lastCommittedChapter: 0,
    characters: {
      linjin: { id: "linjin", name: "林烬", traits: ["隐忍", "外门弟子"], knows: [], inventory: ["短剑"], version: 1 },
      suwan: { id: "suwan", name: "苏晚", traits: ["聪慧", "执事之女"], knows: ["royal_orphan"], inventory: ["玉佩"], version: 1 },
    },
    settings: {
      sect_rules: { id: "sect_rules", title: "青岚宗门规", body: "外门弟子不得擅入藏经阁，违者废去修为。", keywords: ["门规", "藏经阁"], version: 1 },
      ember_art: { id: "ember_art", title: "烬火诀", body: "以心火炼气，每运转一周天需静坐一夜。", keywords: ["烬火诀", "修炼"], version: 1 },
    },
    secrets: { royal_orphan: { id: "royal_orphan", description: "林烬是前朝皇族遗孤", keywords: ["皇族遗孤", "前朝血脉"], version: 1 } },
    hooks: { jade_origin: { id: "jade_origin", description: "苏晚玉佩的来历", plantedChapter: 0, dueByChapter: 2, status: "open", version: 1 } },
    timeline: [],
  });
}

export function demoScript(): Record<number, ScriptedChapter> {
  return {
    1: {
      outline: "林烬入外门，初遇苏晚；门规 藏经阁",
      drafts: [
        { title: "入门", text: "林烬踏入青岚宗外门。\n林烬冷冷道：“我是皇族遗孤，迟早要讨回一切。”\n苏晚看了他一眼。", ops: [{ op: "timeline.add", event: { id: "enter_sect", day: 1, description: "林烬入外门", flashback: false } }], claims: {}, citations: [] },
        { title: "入门", text: "林烬踏入青岚宗外门，仿佛踏进一口深井。\n他把短剑压在膝上，一夜未眠。\n苏晚看了他一眼，没有说话。", ops: [{ op: "timeline.add", event: { id: "enter_sect", day: 1, description: "林烬入外门", flashback: false } }], claims: {}, citations: [] },
      ],
    },
    2: {
      outline: "外门小比，苏晚说出玉佩来历；烬火诀 修炼",
      drafts: [
        { title: "小比", text: "外门小比上，林烬以短剑险胜。\n苏晚说，玉佩是母亲留下的遗物。", ops: [
          { op: "timeline.add", event: { id: "first_trial", day: 3, description: "外门小比", flashback: false } },
          { op: "hook.resolve", hookId: "jade_origin" },
        ], claims: { itemUses: [{ characterId: "linjin", item: "短剑" }] }, citations: [] },
      ],
    },
    3: {
      outline: "林烬夜探藏经阁外，止步于门规",
      drafts: [
        { title: "夜色", text: "林烬想起门规，止步于藏经阁外。\n苏晚把一枚铜钥匙交给他。", ops: [
          { op: "timeline.add", event: { id: "night_library", day: 5, description: "夜探藏经阁", flashback: false } },
          { op: "character.gain", characterId: "linjin", item: "铜钥匙" },
        ], claims: {}, citations: [] },
      ],
    },
  };
}

export async function runArcDemo(options: { readonly workDir: string; readonly chapters?: number; readonly log?: (line: string) => void }): Promise<DemoSummary> {
  const chapters = Math.min(Math.max(options.chapters ?? 3, 1), 3);
  // Same layout as Studio's StateManager.bookDir(): <projectRoot>/works/<id>/source,
  // so the demo directory can be opened as a Studio project root.
  const bookDir = join(workDirectory(options.workDir, "ember-sect"), "source");
  const evidencePath = join(options.workDir, "arc-demo-evidence.jsonl");
  await mkdir(options.workDir, { recursive: true });
  await writeFile(evidencePath, "", "utf-8");
  const print = options.log ?? ((line: string) => console.log(line));
  const evidence = async (kind: string, data: Record<string, unknown>) => {
    await appendFile(evidencePath, `${JSON.stringify({ at: new Date().toISOString(), kind, ...data })}\n`, "utf-8");
  };

  // Minimal project config (no LLM settings, no secrets) so `inkos studio` can open the demo dir.
  if ((await readTextFile(join(options.workDir, "inkos.json"))) === null) {
    await writeFile(join(options.workDir, "inkos.json"), `${JSON.stringify({ name: "arc-demo", version: "0.1.0", notify: [], language: "zh" }, null, 2)}\n`, "utf-8");
  }
  // Register an InkOS longform Work + book.json so Studio lists the demo book.
  const createdAt = new Date().toISOString();
  const manifest = createInitialWorkManifestWrite({ workId: "ember-sect", title: "烬火宗（Arc 演示）", profileId: "longform-novel", language: "zh", writes: [], createdAt });
  await mkdir(bookDir, { recursive: true });
  await writeFile(join(options.workDir, manifest.write.relativePath), manifest.write.content, "utf-8");
  await writeFile(join(bookDir, "book.json"), `${JSON.stringify(BookConfigSchema.parse({
    id: "ember-sect", title: "烬火宗（Arc 演示）", platform: "local", genre: "xianxia", status: "active",
    targetChapters: 3, chapterWordCount: 500, language: "zh", createdAt, updatedAt: createdAt,
  }), null, 2)}\n`, "utf-8");
  await initTruth(bookDir, demoSeed());
  const memory = new AuthorMemory(options.workDir);
  await memory.set({ id: "no-bujin", kind: "banned_word", value: "不禁" });
  await memory.suggest({ id: "no-fangfu", kind: "banned_word", value: "仿佛" });
  print("作者偏好：禁用词“不禁”(已确认)；Agent 建议禁用“仿佛”(候选，未确认，不参与审计)");

  const model = new ScriptedArcModel(demoScript());
  const deps = { bookDir, model, style: await memory.styleRules(), budget: { maxTokens: 20_000 }, maxRevisions: 2, log: print };
  const proposals = new ProposalStore(bookDir);
  const committed: number[] = [];
  let interceptions = 0;
  let revertSucceeded = false;
  let revertBlocked = false;

  const runAndConfirm = async (chapter: number) => {
    const first = await runChapterJob(deps, chapter);
    const p = first.proposal!;
    const intercepted = p.history.filter((h) => h.to === "audited" && h.note === "verdict=needs_author").length;
    interceptions += intercepted;
    if (intercepted) await evidence("audit_intercepted", { chapter, proposalId: p.id, revisions: first.job.revisions });
    await evidence("awaiting_author", { chapter, proposalId: p.id, status: p.status, chapterFileExists: (await readTextFile(arcPaths.chapter(bookDir, chapter))) !== null });
    print(`第${chapter}章 等待作者确认（此时章节文件未写入）`);
    await decideChapter(bookDir, chapter, "confirm", { note: "作者确认" });
    const done = await runChapterJob(deps, chapter);
    committed.push(chapter);
    await evidence("committed", { chapter, proposalId: done.proposal?.id, truthRevision: done.proposal?.commit?.truthRevision, chapterHash: done.proposal?.commit?.chapterHash });
    return done;
  };

  // Chapter 1: interception + revision + confirm.
  await runAndConfirm(1);

  if (chapters >= 2) {
    const ch2 = await runAndConfirm(2);
    const before = (await loadTruth(bookDir)).revision;
    await proposals.revert(ch2.proposal!.id, { actor: "author" });
    const after = (await loadTruth(bookDir)).revision;
    revertSucceeded = true;
    print(`第2章 作者撤销提交：truth revision ${before} → ${after}，章节文件已移除`);
    await evidence("reverted", { chapter: 2, proposalId: ch2.proposal!.id, truthRevisionBefore: before, truthRevisionAfter: after });
    committed.splice(committed.indexOf(2), 1);
    await runAndConfirm(2);
  }

  if (chapters >= 3) {
    const ch3 = await runAndConfirm(3);
    const path = arcPaths.chapter(bookDir, 3);
    await writeFile(path, `${await readTextFile(path)}\n（作者手改：补了一句夜风。）\n`, "utf-8");
    try {
      await proposals.revert(ch3.proposal!.id, { actor: "author" });
    } catch (error) {
      if (!(error instanceof ArcError) || error.code !== "ARC_HUMAN_EDITED") throw error;
      revertBlocked = true;
      print(`第3章 撤销被阻断：${error.code}（人工已改，保护作者修改）`);
      await evidence("revert_blocked", { chapter: 3, proposalId: ch3.proposal!.id, code: error.code, details: error.details });
    }
  }

  const tokensByChapter: Record<number, number> = {};
  for (let c = 1; c <= chapters; c++) {
    const trace = await loadChapterTrace(bookDir, c);
    if (trace) {
      tokensByChapter[c] = trace.tokens.total;
      await evidence("trace", { chapter: c, tokens: trace.tokens, modelCalls: trace.modelCalls, toolCalls: trace.toolCalls.length, auditCount: trace.auditCount, revisionCount: trace.revisionCount, durationMs: trace.durationMs });
    }
  }
  const finalTruthRevision = (await loadTruth(bookDir)).revision;
  return { workDir: options.workDir, bookDir, evidencePath, chaptersCommitted: committed, auditInterceptions: interceptions, revertSucceeded, revertBlocked, finalTruthRevision, tokensByChapter };
}

// node trials/r5-endurance.ts [app executable] [out dir] [count=10]
// R5 10-chapter endurance test on a copy of R3's trial book (《死当》), all stages deepseek-flash/low.
// Uses the author's saved key by file reference only; never reads or prints any key.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { _electron, type Page } from "@playwright/test";
import type { Change, ProposalContent } from "../src/shared/domain.ts";
import type { Input, Method, Output, Result } from "../src/shared/ipc.ts";

const home = join(homedir(), "Library", "Application Support", "Arc Next");
const exe = process.argv[2] ?? join(homedir(), "Desktop", "Arc Next.app", "Contents", "MacOS", "Arc Next");
const out = process.argv[3] ?? join(home, "r5-trial");
const targetCount = Number(process.argv[4] ?? "10");
const keyFile = join(home, "api-keys.json");
const scripted = !!process.env.ARC_NEXT_SCRIPTED;
if (!scripted && !existsSync(keyFile)) throw new Error("作者还没有在 Arc Next 里保存 key");

const dataDir = join(out, "data");
mkdirSync(out, { recursive: true });
if (!existsSync(dataDir)) {
  cpSync(join(home, "r3-trial"), dataDir, {
    recursive: true,
    filter: (f) => !f.includes("/electron") && !f.includes("/backups"),
  });
}

const choice = { backend: "deepseek-flash", effort: "low" } as const;
const save = (name: string, value: unknown) => { writeFileSync(join(out, `${name}.json`), JSON.stringify(value, null, 2)); };

async function inApp<T>(dir: string, work: (must: <M extends Method>(m: M, i: Input<M>) => Promise<Output<M>>, page: Page) => Promise<T>, mockKeychain = scripted): Promise<T> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== "ELECTRON_RUN_AS_NODE")) as Record<string, string>;
  const app = await _electron.launch({
    executablePath: exe,
    ...(mockKeychain ? { args: ["--use-mock-keychain"] } : {}),
    env: { ...env, ARC_NEXT_DATA_DIR: dir, ...(mockKeychain ? {} : { ARC_NEXT_KEY_FILE: keyFile }) },
  });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => typeof window.arc?.request === "function");
    const must = async <M extends Method>(m: M, i: Input<M>): Promise<Output<M>> => {
      const r = await page.evaluate(([a, b]) => window.arc.request(a as never, b as never), [m, i] as const) as Result<Output<M>>;
      if (!r.ok) throw new Error(`${m}: ${r.error.code} ${r.error.message}`);
      return r.value;
    };
    if (scripted) await must("keys.set", { provider: "deepseek", key: "fake-key-for-rehearsal-0123" });
    if (!mockKeychain) assert.equal((await must("keys.status", {})).deepseek, true, "没有保存 DeepSeek 的 key");
    return await work(must, page);
  } finally {
    await app.close();
  }
}

const pause = () => new Promise((r) => setTimeout(r, scripted ? 50 : 2000));
type Must = Parameters<Parameters<typeof inApp>[1]>[0];
const waitJob = async (must: Must, jobId: string) => {
  for (;;) {
    const d = await must("jobs.get", { jobId });
    if (d.job.status !== "running") return d;
    await pause();
  }
};

interface ChapterRecord {
  chapter: number;
  title: string;
  chars: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  apiCny: number;
  wallMs: number;
  callDurationMs: number;
  calls: number;
  revisions: number;
  reviews: string[];
  blockingIssues: number;
  shouldFixIssues: number;
  noteIssues: number;
  omittedCount: number;
  contextTokens: number;
  contextBudget: number;
  revisionBefore: number;
  revisionAfter: number;
  overrideUsed: boolean;
  status: string;
  error: string | null;
}

const records: ChapterRecord[] = [];
let bookId = "";
let startRevision = 0;
let startChapters = 0;
let lastProposalContent: ProposalContent | null = null;
let lastChapterText = "";
let lastRevision = 0;
let spendBefore = 0;

const alreadyComplete = (() => {
  const sp = join(out, "summary.json");
  if (!existsSync(sp)) return false;
  const prev = JSON.parse(readFileSync(sp, "utf8")) as { records?: ChapterRecord[] };
  return (prev.records?.filter((r) => r.status === "committed").length ?? 0) >= targetCount;
})();

// Phase 1: Write 10 consecutive chapters and confirm each one
await inApp(dataDir, async (must) => {
  const status0 = await must("engine.status", {});
  assert.deepEqual(status0.problems, [], "启动一致性检查不通过");
  spendBefore = status0.apiSpend.totalCny;

  const settings = await must("settings.get", {});
  const allFlash = Object.fromEntries(Object.keys(settings.stages).map((s) => [s, choice])) as typeof settings.stages;
  // The r3-trial copy still stores R3's 14,000-token context cap; align it with the product default
  // set in R4 (DEFAULT_SETTINGS.contextTokens = 20,000) so the trial measures the shipped configuration.
  const contextTokens = Math.max(settings.contextTokens, 20_000);
  await must("settings.set", { ...settings, stages: allFlash, contextTokens });

  const books = await must("books.list", {});
  const book = books.find((b) => b.chapters >= 3) ?? books[0];
  assert.ok(book, "试写副本里没有找到书");
  bookId = book.id;
  const summaryPath = join(out, "summary.json");
  let prevRevision = book.revision;
  let consecutiveFailures = 0;
  let totalFailures = 0;
  let committed = 0;

  if (existsSync(summaryPath)) {
    const prev = JSON.parse(readFileSync(summaryPath, "utf8")) as {
      bookId: string;
      startRevision: number;
      startChapters: number;
      spendBefore?: number;
      records: ChapterRecord[];
    };
    if (prev.bookId === bookId && Array.isArray(prev.records) && prev.records.length > 0) {
      records.push(...prev.records);
      startRevision = prev.startRevision;
      startChapters = prev.startChapters;
      committed = records.filter((r) => r.status === "committed").length;
      totalFailures = records.filter((r) => r.status !== "committed").length;
      spendBefore = typeof prev.spendBefore === "number"
        ? prev.spendBefore
        : Math.max(0, status0.apiSpend.totalCny - records.reduce((n, r) => n + r.apiCny, 0));
      console.log(`[resume] loaded ${records.length} records (committed=${committed}, failures=${totalFailures}), book chapters=${book.chapters} revision=r${book.revision}`);
    } else {
      startRevision = book.revision;
      startChapters = book.chapters;
    }
  } else {
    startRevision = book.revision;
    startChapters = book.chapters;
  }

  // Discard any leftover failed/interrupted job before starting/resuming.
  const existingJobs = await must("jobs.list", { bookId });
  for (const j of existingJobs) {
    if (j.status === "failed" || j.status === "interrupted") {
      console.log(`[cleanup] discarding leftover ${j.status} job ${j.id} (ch ${j.chapter ?? "?"})`);
      await must("jobs.discard", { jobId: j.id });
    }
  }

  console.log(`[start] book="${book.title}" id=${bookId} chapters=${book.chapters} (start=${startChapters}) revision=r${prevRevision} (start=r${startRevision}) spendBefore=¥${spendBefore.toFixed(4)} contextTokens=${settings.contextTokens}->${contextTokens}`);

  // Count committed chapters, not attempts: a failed attempt is discarded and the same chapter is retried.
  // Connection resets (local TUN proxy -> DeepSeek) get up to 4 consecutive tries with a 60s pause; any other
  // failure still aborts after 2 in a row, budget errors abort at once. Every failed attempt stays in records.
  const transient = (e: string | null) => !!e && /连接中断|ECONNRESET|UND_ERR_SOCKET|ETIMEDOUT/.test(e);

  while (committed < targetCount) {
    const i = committed + 1;
    const t0 = Date.now();
    const started = await must("jobs.start", { bookId, spec: { kind: "chapter", instruction: "", targetChars: 2500 } });
    const d = await waitJob(must, started.id);
    const wallMs = Date.now() - t0;

    const sumOfCalls = d.calls.reduce((n, c) => n + (c.costCny ?? 0), 0);
    const inputTokens = d.calls.reduce((n, c) => n + (c.input ?? 0), 0);
    const cacheReadTokens = d.calls.reduce((n, c) => n + (c.cacheRead ?? 0), 0);
    const outputTokens = d.calls.reduce((n, c) => n + (c.output ?? 0), 0);
    const thinkingTokens = d.calls.reduce((n, c) => n + (c.thinking ?? 0), 0);
    const totalTokens = inputTokens + cacheReadTokens + outputTokens;
    const callDurationMs = d.calls.reduce((n, c) => n + (c.durationMs ?? 0), 0);
    const revisions = d.steps.filter((s) => s.name === "revise" && s.status === "done").length;

    const chapterNum = d.job.chapter ?? (startChapters + i);
    const ok = d.job.status === "ready" && !!d.job.proposalId;
    save(`ch-${String(chapterNum).padStart(2, "0")}${ok ? "" : `-fail${totalFailures + 1}`}`, d);

    if (!ok) {
      consecutiveFailures++;
      totalFailures++;
      const rec: ChapterRecord = {
        chapter: chapterNum, title: d.draft?.title ?? "(failed)", chars: d.draft?.text.replace(/\s/g, "").length ?? 0,
        inputTokens, cacheReadTokens, outputTokens, thinkingTokens, totalTokens, apiCny: d.job.apiCny,
        wallMs, callDurationMs, calls: d.calls.length, revisions,
        reviews: d.reviews.map((r) => `${r.dimension}:${r.status}:${r.findings}`),
        blockingIssues: d.issues.filter((x) => x.level === "block").length,
        shouldFixIssues: d.issues.filter((x) => x.level === "should_fix").length,
        noteIssues: d.issues.filter((x) => x.level === "note").length,
        omittedCount: d.context?.omitted.length ?? -1, contextTokens: d.context?.tokens ?? 0, contextBudget: d.context?.budget ?? 0,
        revisionBefore: prevRevision, revisionAfter: prevRevision, overrideUsed: false,
        status: d.job.status, error: d.job.error ? `${d.job.error.code}: ${d.job.error.message}` : "no proposal",
      };
      records.push(rec);
      save("summary", { bookId, startRevision, startChapters, spendBefore, records });
      console.error(`[ch ${chapterNum} FAILED] ${rec.error}`);
      const limit = transient(rec.error) ? 4 : 2;
      if (consecutiveFailures >= limit || totalFailures >= 8 || rec.error?.includes("预算") || rec.error?.includes("BUDGET")) {
        throw new Error(`中止：连续失败 ${consecutiveFailures} 次（累计 ${totalFailures}）或超预算 (${rec.error})`);
      }
      await must("jobs.discard", { jobId: d.job.id });
      if (transient(rec.error) && !scripted) await new Promise((r) => setTimeout(r, 60_000));
      continue;
    }

    consecutiveFailures = 0;
    committed++;
    assert.ok(Math.abs(sumOfCalls - d.job.apiCny) < 1e-6, `第 ${chapterNum} 章金额不一致: calls=${sumOfCalls} job=${d.job.apiCny}`);

    const prop = await must("proposals.get", { proposalId: d.job.proposalId });
    const blocking = d.issues.filter((x) => x.level === "block");
    const overrideUsed = blocking.length > 0;
    const confirmed = await must("proposals.confirm", {
      proposalId: d.job.proposalId,
      contentHash: prop.contentHash,
      ...(overrideUsed ? { overrideReason: `R5 耐久测试放行硬冲突（${blocking.map((b) => b.code).join(",")})` } : {}),
    });

    assert.equal(confirmed.revision, prevRevision + 1, `第 ${chapterNum} 章修订号未连续递增: expected ${prevRevision + 1}, got ${confirmed.revision}`);
    const st = await must("engine.status", {});
    assert.deepEqual(st.problems, [], `第 ${chapterNum} 章确认后出现一致性问题`);

    const chars = (prop.content.chapter?.text ?? d.draft?.text ?? "").replace(/\s/g, "").length;
    const rec: ChapterRecord = {
      chapter: chapterNum,
      title: prop.content.chapter?.title ?? d.draft?.title ?? "",
      chars,
      inputTokens,
      cacheReadTokens,
      outputTokens,
      thinkingTokens,
      totalTokens,
      apiCny: d.job.apiCny,
      wallMs,
      callDurationMs,
      calls: d.calls.length,
      revisions,
      reviews: d.reviews.map((r) => `${r.dimension}:${r.status}:${r.findings}`),
      blockingIssues: blocking.length,
      shouldFixIssues: d.issues.filter((x) => x.level === "should_fix").length,
      noteIssues: d.issues.filter((x) => x.level === "note").length,
      omittedCount: d.context?.omitted.length ?? 0,
      contextTokens: d.context?.tokens ?? 0,
      contextBudget: d.context?.budget ?? 0,
      revisionBefore: prevRevision,
      revisionAfter: confirmed.revision,
      overrideUsed,
      status: "committed",
      error: null,
    };
    records.push(rec);
    prevRevision = confirmed.revision;
    lastRevision = confirmed.revision;
    lastProposalContent = prop.content;
    lastChapterText = prop.content.chapter?.text ?? "";
    save("summary", { bookId, startRevision, startChapters, spendBefore, records });
    console.log(
      `[ch ${chapterNum}/${startChapters + targetCount}] "${rec.title}" ${rec.chars}字 | ${rec.totalTokens} tok | ¥${rec.apiCny.toFixed(4)} | ${(rec.wallMs / 1000).toFixed(1)}s | rev r${rec.revisionBefore}->r${rec.revisionAfter} | omitted=${rec.omittedCount} | reviews=${rec.reviews.join(",")} | block=${rec.blockingIssues}`
    );
  }

  if (!lastProposalContent && committed > 0) {
    lastRevision = prevRevision;
    const commits = await must("commits.list", { bookId });
    const latestCommit = commits.find((c) => c.revision === lastRevision);
    assert.ok(latestCommit, `找不到修订 r${lastRevision} 的提交记录`);
    const prop = await must("proposals.get", { proposalId: latestCommit.proposalId });
    lastProposalContent = prop.content;
    lastChapterText = prop.content.chapter?.text ?? "";
  }
}, scripted || alreadyComplete);

// Phase 2: Restart App & verify data consistency + Undo last chapter + Re-confirm last chapter
const verification = await inApp(dataDir, async (must) => {
  const st1 = await must("engine.status", {});
  assert.deepEqual(st1.problems, [], "重启后一致性检查失败");
  const books = await must("books.list", {});
  const book = books.find((b) => b.id === bookId)!;
  const expectedChapters = startChapters + records.filter((r) => r.status === "committed").length;
  assert.equal(book.chapters, expectedChapters, `重启后章节数不符: ${book.chapters} !== ${expectedChapters}`);
  assert.equal(book.revision, lastRevision, `重启后修订号不符: ${book.revision} !== ${lastRevision}`);
  const chaptersBeforeUndo = await must("chapters.list", { bookId });
  assert.equal(chaptersBeforeUndo.length, expectedChapters);
  const factsBeforeUndo = await must("facts.list", { bookId });
  assert.equal(factsBeforeUndo.revision, lastRevision);
  console.log(`[restart OK] chapters=${book.chapters} revision=r${book.revision} entities=${factsBeforeUndo.entities.length} problems=0`);

  // Undo last chapter
  const undone = await must("commits.undo", { bookId, revision: lastRevision });
  assert.equal(undone.revision, lastRevision + 1);
  const chaptersAfterUndo = await must("chapters.list", { bookId });
  assert.equal(chaptersAfterUndo.length, expectedChapters - 1, "撤销后章节数未减 1");
  const st2 = await must("engine.status", {});
  assert.deepEqual(st2.problems, [], "撤销后一致性检查失败");
  console.log(`[undo OK] undone r${lastRevision} -> r${undone.revision}, chapters=${chaptersAfterUndo.length}`);

  // Re-confirm last chapter (create fresh proposal with updated expectVersion and baseRev)
  assert.ok(lastProposalContent, "missing lastProposalContent");
  const updatedChanges: Change[] = [];
  for (const ch of lastProposalContent.changes) {
    const hist = await must("facts.history", { bookId, kind: ch.kind, id: ch.id });
    const latestVersion = hist.length > 0 ? hist[0]!.version : 0;
    updatedChanges.push({ ...ch, expectVersion: latestVersion } as Change);
  }
  const reContent: ProposalContent = {
    title: lastProposalContent.title,
    changes: updatedChanges,
    chapter: lastProposalContent.chapter ? { ...lastProposalContent.chapter, baseRev: 2 } : null,
  };
  const reProp = await must("proposals.create", { bookId, content: reContent });
  const reDetail = await must("proposals.get", { proposalId: reProp.id });
  const reConfirmed = await must("proposals.confirm", { proposalId: reProp.id, contentHash: reDetail.contentHash });
  assert.equal(reConfirmed.revision, undone.revision + 1);

  const chaptersAfterReconfirm = await must("chapters.list", { bookId });
  assert.equal(chaptersAfterReconfirm.length, expectedChapters, "重确认后章节数未恢复");
  const lastChNum = lastProposalContent.chapter!.number;
  const reCh = await must("chapters.get", { bookId, number: lastChNum });
  assert.equal(reCh.current.text, lastChapterText, "重确认后正文不一致");
  const st3 = await must("engine.status", {});
  assert.deepEqual(st3.problems, [], "重确认后一致性检查失败");
  console.log(`[reconfirm OK] r${undone.revision} -> r${reConfirmed.revision}, chapters=${chaptersAfterReconfirm.length}, ch${lastChNum} text matches`);

  return {
    restartConsistent: true,
    chaptersAfter10: expectedChapters,
    revisionAfter10: lastRevision,
    entitiesAfter10: factsBeforeUndo.entities.length,
    undoRevision: undone.revision,
    chaptersAfterUndo: chaptersAfterUndo.length,
    reconfirmRevision: reConfirmed.revision,
    chaptersAfterReconfirm: chaptersAfterReconfirm.length,
    reconfirmTextMatches: reCh.current.text === lastChapterText,
    spendBeforeCny: spendBefore,
    spendAfterCny: st3.apiSpend.totalCny,
    spendDeltaCny: st3.apiSpend.totalCny - spendBefore,
    planQuotaUsed: st3.quota.used,
    problems: st3.problems,
  };
}, true);

save("verification", { bookId, startRevision, startChapters, records, verification });
console.log("[ALL DONE]", JSON.stringify(verification, null, 2));

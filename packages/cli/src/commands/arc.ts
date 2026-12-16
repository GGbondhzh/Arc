import { Command } from "commander";
import { resolve } from "node:path";
import { arc, StateManager } from "@actalk/inkos-core";
import { log, logError } from "../utils.js";

/** Arc core-loop commands (Arc fork addition). Default: scripted model, no API key. `arc chapter --real-model` uses the project's configured LLM. */
export const arcCommand = new Command("arc").description("Arc core loop: truth → proposal → audit → author confirm → commit → eval");

arcCommand
  .command("demo")
  .description("Run the scripted 3-chapter Arc demo (audit interception, confirmed commits, revert, blocked revert)")
  .option("--dir <path>", "Empty working directory for the demo book", "")
  .option("--chapters <n>", "Chapters to run (1-3)", "3")
  .action(async (opts: { dir: string; chapters: string }) => {
    try {
      const workDir = resolve(opts.dir || `arc-demo-${Date.now()}`);
      const summary = await arc.runArcDemo({ workDir, chapters: Number(opts.chapters), log });
      log("");
      log(`已落盘章节: ${summary.chaptersCommitted.join(", ")}`);
      log(`审计拦截次数: ${summary.auditInterceptions}`);
      log(`撤销成功: ${summary.revertSucceeded ? "是" : "否"}；人工已改阻断撤销: ${summary.revertBlocked ? "是" : "否"}`);
      log(`最终 truth revision: ${summary.finalTruthRevision}`);
      log(`每章 token（fake 模型上报）: ${JSON.stringify(summary.tokensByChapter)}`);
      log(`证据日志: ${summary.evidencePath}`);
    } catch (error) {
      logError(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

arcCommand
  .command("eval")
  .description("Run the deterministic consistency eval set (plus regression set) and report pass counts")
  .option("--regression <path>", "Regression set JSON; failing cases are appended here")
  .option("--fake-judge", "Add the deterministic stand-in judge layer")
  .option("--json", "Print JSON")
  .action(async (opts: { regression?: string; fakeJudge?: boolean; json?: boolean }) => {
    try {
      const evalSet = arc.consistencyCases();
      const regression = opts.regression ? await arc.loadRegressionSet(resolve(opts.regression)) : [];
      const byId = new Map([...evalSet, ...regression].map((c) => [c.id, c]));
      const cases = [...byId.values()];
      const run = await arc.runConsistencyEval(cases, opts.fakeJudge ? { judge: arc.fakeJudge } : {});
      const added = opts.regression ? await arc.recordRegressions(resolve(opts.regression), cases, run) : [];
      if (opts.json) {
        log(JSON.stringify({ total: run.total, passed: run.passed, failed: run.failed, regressionAdded: added }, null, 2));
      } else {
        for (const r of run.results) log(`${r.pass ? "PASS" : "FAIL"}  ${r.id}  expected=[${r.expectedCodes.join(",")}] actual=[${r.actualCodes.join(",")}]`);
        log(`\n通过 ${run.passed}/${run.total}${added.length ? `；新增回归样本 ${added.join(", ")}` : ""}`);
      }
      if (run.failed.length) process.exitCode = 1;
    } catch (error) {
      logError(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

function bookDirFor(root: string, book: string): string {
  return new StateManager(root).bookDir(book);
}

arcCommand
  .command("chapter")
  .description("Run one Arc chapter job until it waits for the author (default: scripted demo model; --real-model uses the project's configured LLM)")
  .argument("<chapter>", "Chapter number")
  .option("--root <path>", "Project root (directory with inkos.json)", ".")
  .option("--book <id>", "Book id", "ember-sect")
  .option("--real-model", "Use the model service configured for this project (inkos.json / Studio 模型配置)")
  .option("--backend <backend>", "With --real-model: api (inkos.json + key) or claude-cli (your logged-in local claude CLI / subscription)")
  .option("--max-tokens <n>", "Per-chapter token budget")
  .option("--resume-halted", "Continue a job halted by the budget")
  .action(async (chapterArg: string, opts: { root: string; book: string; realModel?: boolean; backend?: string; maxTokens?: string; resumeHalted?: boolean }) => {
    try {
      const root = resolve(opts.root);
      const chapter = Number(chapterArg);
      if (opts.backend && opts.backend !== "api" && opts.backend !== "claude-cli") throw new Error("--backend must be api or claude-cli");
      const env = opts.backend ? { ...process.env, ARC_MODEL_BACKEND: opts.backend } : process.env;
      const model = opts.realModel ? await arc.resolveArcModelForProject(root, { env }) : new arc.ScriptedArcModel(arc.demoScript());
      if (!model) throw new arc.ArcError("ARC_MODEL_UNAVAILABLE", "No usable model service is configured for this project; configure one in Studio → 模型配置 (or inkos.json + secrets), then retry.");
      if (!opts.realModel) log("使用脚本化演示模型（只有第 1–3 章有脚本）；加 --real-model 使用已配置的模型服务。");
      const style = await new arc.AuthorMemory(root).styleRules();
      const result = await arc.runChapterJob({
        bookDir: bookDirFor(root, opts.book), model, style, log,
        ...(opts.maxTokens ? { budget: { maxTokens: Number(opts.maxTokens) } } : {}),
      }, chapter, { resumeHalted: opts.resumeHalted === true });
      log(`job: stage=${result.job.stage} status=${result.job.status}${result.job.lastError ? ` lastError=${result.job.lastError.code}` : ""}`);
      if (result.proposal) log(`proposal: ${result.proposal.id} ${result.proposal.status} verdict=${result.proposal.audit?.verdict ?? "-"}`);
    } catch (error) {
      logError(error instanceof arc.ArcError ? `${error.code}: ${error.message}` : error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

arcCommand
  .command("decide")
  .description("Author decision for a chapter waiting at await_author: confirm (then commit) or reject")
  .argument("<chapter>", "Chapter number")
  .argument("<decision>", "confirm | reject")
  .option("--root <path>", "Project root", ".")
  .option("--book <id>", "Book id", "ember-sect")
  .option("--override <codes>", "Comma-separated blocking issue codes the author accepts")
  .option("--note <text>", "Decision note")
  .action(async (chapterArg: string, decision: string, opts: { root: string; book: string; override?: string; note?: string }) => {
    try {
      if (decision !== "confirm" && decision !== "reject") throw new Error("decision must be confirm or reject");
      const bookDir = bookDirFor(resolve(opts.root), opts.book);
      const chapter = Number(chapterArg);
      await arc.decideChapter(bookDir, chapter, decision, {
        ...(opts.override ? { overrideIssueCodes: opts.override.split(",").map((s) => s.trim()).filter(Boolean) } : {}),
        ...(opts.note ? { note: opts.note } : {}),
      });
      const result = await arc.continueAfterAuthorDecision(bookDir, chapter);
      log(`job: stage=${result?.job.stage} status=${result?.job.status}; proposal ${result?.proposal?.id} ${result?.proposal?.status}`);
    } catch (error) {
      logError(error instanceof arc.ArcError ? `${error.code}: ${error.message}` : error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

import { Command } from "commander";
import { resolve } from "node:path";
import { arc } from "@actalk/inkos-core";
import { log, logError } from "../utils.js";

/** Arc core-loop commands (Arc fork addition). Uses a scripted model: no API key needed. */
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

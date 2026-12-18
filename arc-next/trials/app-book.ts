import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { _electron, type Page } from "@playwright/test";
import type { Input, Method, Output, Result } from "../src/shared/ipc.ts";

const [dataDir = "", out = "", action = "", arg = ""] = process.argv.slice(2);
if (!dataDir || !out || !action) throw new Error("usage: see the top of this file");
const brief = JSON.parse(readFileSync(new URL("./r3-brief.json", import.meta.url), "utf8")) as { title: string; premise: string; chapters: number; targetChars: number; directions: string[] };
mkdirSync(dataDir, { recursive: true }); mkdirSync(out, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== "ELECTRON_RUN_AS_NODE")) as Record<string, string>;
const app = await _electron.launch({ args: [new URL("..", import.meta.url).pathname], env: { ...env, ARC_NEXT_DATA_DIR: dataDir } });
const read = async <M extends Method>(page: Page, method: M, input: Input<M>): Promise<Output<M>> => {
  const r = await page.evaluate(([m, i]) => window.arc.request(m as never, i as never), [method, input] as const) as Result<Output<M>>;
  if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
  return r.value;
};
try {
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForFunction(() => typeof window.arc?.request === "function");
  const nav = page.getByRole("navigation", { name: "主导航" });
  const tab = (name: string | RegExp) => nav.getByRole("button", { name }).click();
  const shot = (name: string) => page.screenshot({ path: join(out, `${name}.png`), fullPage: true });
  await nav.getByRole("button").first().waitFor();
  const openNewBook = () => page.getByLabel("切换作品").selectOption("__new__");
  const latest = async () => { const b = (await read(page, "books.list", {})).find((x) => x.title === brief.title)!; return { book: b, job: (await read(page, "jobs.list", { bookId: b.id }))[0]! }; };
  const wait = async () => {
    for (;;) {
      const { job } = await latest();
      if (job.status !== "running") {
        const d = await read(page, "jobs.get", { jobId: job.id });
        for (const c of d.calls) console.log(`  ${c.step} ${c.backend}/${c.effort} ${c.status} ${c.charged} token（输出 ${c.output}）${((c.durationMs ?? 0) / 1000).toFixed(0)}s ${c.error ?? ""}`);
        const name = job.kind === "foundation" ? "foundation" : `chapter-${job.chapter}`;
        const p = job.proposalId ? await read(page, "proposals.get", { proposalId: job.proposalId }) : null;
        writeFileSync(join(out, `${name}.json`), JSON.stringify({ job: d.job, steps: d.steps, calls: d.calls, plan: d.plan, context: d.context, evidence: p?.evidence, content: p?.content }, null, 1));
        console.log(`${name} → ${job.status}，${job.tokens} token，正文 ${p?.content.chapter?.text?.replace(/\s/g, "").length ?? "-"} 字`, job.error ?? "", job.outcomeUnknown ? "结果不明" : "");
        for (const r of d.reviews) console.log(`  核验 ${r.dimension} ${r.status} 意见 ${r.findings} 作废 ${r.discarded} ${r.reason ?? ""}`);
        for (const i of d.issues) console.log(`  [${i.level}/${i.source}/${i.dimension}] ${i.code} ${i.message}${i.quote ? ` “${i.quote}”` : ""}`);
        await page.waitForTimeout(800); await shot(name);
        if (job.status !== "ready") process.exitCode = 1;
        return;
      }
      await page.waitForTimeout(1500);
    }
  };

  if (action === "settings") {
    await tab(/设置/);
    await page.getByText("高级选项").click();
    await page.getByLabel("当日预算上限（token）").fill(arg);
    await page.getByRole("button", { name: "保存设置" }).click();
    await page.waitForTimeout(600); await shot("settings");
    console.log(JSON.stringify(await read(page, "settings.get", {})));
  } else if (action === "foundation") {
    if ((await read(page, "books.list", {})).length > 0) await openNewBook();
    else await page.getByRole("main").getByRole("button", { name: "新建作品" }).click();
    await page.getByLabel("新书标题").fill(brief.title);
    await page.getByLabel("规划章数").fill(String(brief.chapters));
    await page.getByLabel("故事梗概").fill(brief.premise);
    await page.getByRole("button", { name: "创建并生成故事设定" }).click();
    await page.waitForTimeout(1500);
    await wait();
  } else if (action === "chapter") {
    await tab(/写作/);
    await page.getByPlaceholder(/林砚用锈钥匙/).fill(brief.directions[Number(arg) - 1]!);
    const presets = await page.getByLabel("篇幅").locator("option").evaluateAll((os) => os.map((o) => Number((o as HTMLOptionElement).value)));
    const length = presets.reduce((a, b) => (Math.abs(b - brief.targetChars) < Math.abs(a - brief.targetChars) ? b : a));
    console.log(`篇幅 ${length}（目标 ${brief.targetChars}）`);
    await page.getByLabel("篇幅").selectOption(String(length));
    await page.getByRole("button", { name: "写下一章", exact: true }).click();
    await page.waitForTimeout(1500);
    await wait();
  } else if (action === "resume") {
    await tab(/写作/);
    await page.getByRole("button", { name: "继续写" }).click();
    await page.waitForTimeout(1500);
    await wait();
  } else if (action === "confirm") {
    const before = (await latest()).book.revision;
    await tab(/写作/);
    await page.getByRole("button", { name: /^采用(这一章)?$/ }).click();
    if (arg) { await page.getByLabel("仍要采用的原因").fill(arg); await page.getByRole("button", { name: "写明原因并采用" }).click(); }
    await page.waitForTimeout(1200);
    const { book } = await latest();
    console.log(`revision ${before} → ${book.revision}`);
    await shot(`confirmed-r${book.revision}`);
    if (book.revision !== before + 1) process.exitCode = 1;
  } else throw new Error(`unknown action ${action}`);
} finally { await app.close(); }

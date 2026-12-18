import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { _electron } from "@playwright/test";
import type { Input, Method, Output, Result } from "../src/shared/ipc.ts";

const [exe, out, step] = process.argv.slice(2);
if (!exe || !out || !["sheet", "label", "run"].includes(step ?? "")) throw new Error("usage: judge-calibrate.ts <app executable> <out dir> sheet|label|run");
const keyFile = join(homedir(), "Library", "Application Support", "Arc Next", "api-keys.json"), data = join(out, "data");
mkdirSync(out, { recursive: true });
if (step === "run" && !existsSync(keyFile)) throw new Error("作者还没有在 Arc Next 里保存 DeepSeek key");

const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && k !== "ELECTRON_RUN_AS_NODE")) as Record<string, string>;
const app = await _electron.launch({ executablePath: exe, env: { ...env, ARC_NEXT_DATA_DIR: data, ARC_NEXT_KEY_FILE: keyFile } });
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => typeof window.arc?.request === "function");
  const must = async <M extends Method>(m: M, i: Input<M>): Promise<Output<M>> => {
    const r = await page.evaluate(([a, b]) => window.arc.request(a as never, b as never), [m, i] as const) as Result<Output<M>>;
    if (!r.ok) throw new Error(`${m}: ${r.error.code} ${r.error.message}`);
    return r.value;
  };
  if (step === "sheet") {
    console.log("新加入样本", (await must("judge.seed", {})).added);
    const { samples } = await must("judge.samples", {}), open = samples.filter((s) => s.score === null);
    const texts = await Promise.all(open.map(async (s) => ({ s, text: (await must("judge.text", { id: s.id })).text })));
    writeFileSync(join(out, "judge-sheet.md"), `# Judge 校准打分表\n\n0 = 不能用：看不懂、前后矛盾，或大段空话\n1 = 要改：能读，但生硬、重复、人物不像人说话或拖沓\n2 = 可以直接用：人物和事件清楚，读完想看下一章\n\n按自己的感觉打，不用管别人怎么打。分数填进 judge-labels.json。\n\n${texts.map(({ s, text }) => `## 样本 ${s.id}\n\n${text}\n`).join("\n")}`);
    writeFileSync(join(out, "judge-labels.json"), JSON.stringify(Object.fromEntries(open.map((s) => [String(s.id), null])), null, 1));
    console.log(`打分表：${join(out, "judge-sheet.md")}，共 ${open.length} 篇`);
  }
  if (step === "label") {
    const labels = JSON.parse(readFileSync(join(out, "judge-labels.json"), "utf8")) as Record<string, number | null>;
    let n = 0;
    for (const [id, score] of Object.entries(labels)) if (score === 0 || score === 1 || score === 2) { await must("judge.label", { id: Number(id), score }); n++; }
    console.log("已记录分数", n);
  }
  if (step === "run") {
    const { id } = await must("judge.run", { choice: { backend: "deepseek-flash", effort: "low" } });
    for (;;) { const d = await must("evals.get", { id }); if (d.run.status !== "running") { console.log("Judge", d.run.status, d.run.error ?? "", `¥${d.run.costCny}`); break; } await new Promise((r) => setTimeout(r, 1500)); }
    const { calibration } = await must("judge.samples", {});
    writeFileSync(join(out, "judge-calibration.json"), JSON.stringify(calibration, null, 1));
    console.log(JSON.stringify(calibration, null, 1));
  }
} finally { await app.close(); }

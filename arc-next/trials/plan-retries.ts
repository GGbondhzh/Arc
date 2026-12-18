import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { DatabaseSync } from "node:sqlite";

const path = process.argv[2] ?? join(homedir(), "Library", "Application Support", "Arc Next", "r3-trial", "arc.db");
if (!existsSync(path)) { console.error(`找不到数据库：${path}\n用法：node trials/plan-retries.ts <arc.db 路径>`); process.exit(1); }
const db = new DatabaseSync(path, { readOnly: true });

type Plan = { title: string; scenes: Array<{ characterIds: string[] }>; hooks: Array<{ id: string }> };
type Call = { step_id: number; job_id: string; chapter: number | null; id: number; charged: number; input: number; cache_write: number; cache_read: number; output: number; reply: string };
const calls = db.prepare(`SELECT c.step_id, s.job_id, j.chapter, c.id, c.charged, c.input, c.cache_write, c.cache_read, c.output, c.reply
  FROM model_calls c JOIN job_steps s ON s.id = c.step_id JOIN jobs j ON j.id = s.job_id
  WHERE s.name = 'plan' AND c.status = 'ok' ORDER BY c.id`).all() as unknown as Call[];
const byStep = Map.groupBy(calls, (c) => c.step_id);
const plan = (c: Call): Plan | undefined => { const r = JSON.parse(c.reply) as { structured?: Plan; text: string }; try { return r.structured ?? JSON.parse(r.text) as Plan; } catch { return undefined; } };
const known = (bookOf: string, key: string) => !!db.prepare("SELECT 1 FROM entities e JOIN jobs j ON j.book_id = e.book_id WHERE j.id = ? AND e.kind || '/' || e.id = ?").get(bookOf, key);

for (const [stepId, list] of byStep) {
  const first = list[0]!;
  console.log(`\n第 ${first.chapter} 章规划（步骤 ${stepId}）：${list.length} 次调用，${list.map((c) => `${c.charged} tok（输入 ${c.input}+写缓存 ${c.cache_write}+读缓存 ${c.cache_read}，输出 ${c.output}）`).join("；")}`);
  if (list.length < 2) continue;
  const p = plan(first);
  if (!p) { console.log("  第一次输出不是合法 JSON"); continue; }
  const ids = [...new Set(p.scenes.flatMap((x) => x.characterIds))];
  console.log(`  第一次：章名「${p.title}」${/[一-鿿]/.test(p.title) ? "" : "（不是中文）"}，${p.scenes.length} 个场景`);
  console.log(`  角色 id：${ids.map((id) => `${id}${known(first.job_id, `character/${id}`) ? "" : "（资料里没有）"}`).join("、")}`);
  console.log(`  伏笔 id：${p.hooks.map((h) => `${h.id}${known(first.job_id, `hook/${h.id}`) ? "" : "（资料里没有）"}`).join("、") || "无"}`);
}

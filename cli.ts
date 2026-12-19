import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { diffSnapshots, fetchChart, listCharts, localDate, previousSnapshot, readSnapshot, runDaily } from "./src/daily.ts";
import { RadarError } from "./src/errors.ts";
import { fetchPublicPage } from "./src/page.ts";
import { runTrends, trendHistory, TREND_SOURCES } from "./src/trends.ts";

const USAGE = `arc-radar：读取网文平台公开榜单，每天存一份快照并和上一份对比

  node cli.ts list                               列出全部榜单 key
  node cli.ts daily [--out 目录] [--only k1,k2] [--force] [--pause 毫秒]
                                                 读取今天的快照（已有就跳过），和上一份对比，输出汇总 JSON
  node cli.ts fetch <key>                        读一个榜单，输出 JSON，不落盘
  node cli.ts diff <key> [--out 目录] [--date 日期]  对比某天与它之前最近一份快照
  node cli.ts page <url>                         打开一个公开页面，输出正文
  node cli.ts trends [--out 目录] [--only id1,id2] [--force]
                                                 记录今天的公开热搜热词（B站、百度、头条），输出新冒出的、回潮的、连续上榜的、多平台同时上榜的
  node cli.ts trends --list                      列出热榜来源
  node cli.ts word <词> [--out 目录]             查一个词在历史热榜里的记录

  --out 默认取环境变量 ARC_RADAR_DIR，否则 ./radar-data
  退出码：0 全部成功；2 有榜单失败；1 用法错误或全部失败`;

const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
const fail = (message: string, code = 1): never => { process.stderr.write(`${message}\n`); process.exit(code); };

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { out: { type: "string" }, only: { type: "string" }, force: { type: "boolean" }, pause: { type: "string" }, date: { type: "string" }, list: { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  const [command, arg] = positionals;
  const dir = resolve(values.out ?? process.env["ARC_RADAR_DIR"] ?? "radar-data");
  if (values.help || !command) { process.stdout.write(`${USAGE}\n`); return; }
  if (command === "list") return print(listCharts());
  if (command === "trends") {
    if (values.list) return print(TREND_SOURCES.map(({ parse: _, kind: __, ...s }) => s));
    const sources = values.only?.split(",").map((k) => k.trim()).filter(Boolean);
    const summary = await runTrends({ dir, ...(sources ? { sources } : {}), force: values.force ?? false, log: (line) => process.stderr.write(`${line}\n`) });
    print(summary);
    process.exitCode = summary.failed === 0 ? 0 : summary.ok === 0 ? 1 : 2;
    return;
  }
  if (command === "daily") {
    const keys = values.only?.split(",").map((k) => k.trim()).filter(Boolean);
    const pause = values.pause === undefined ? undefined : Number(values.pause);
    if (pause !== undefined && !(pause >= 0)) fail("--pause 需要一个非负数");
    const summary = await runDaily({ dir, ...(keys ? { keys } : {}), ...(pause !== undefined ? { pauseMs: pause } : {}), force: values.force ?? false, log: (line) => process.stderr.write(`${line}\n`) });
    print(summary);
    process.exitCode = summary.failed === 0 ? 0 : summary.ok === 0 ? 1 : 2;
    return;
  }
  if (!arg) fail(USAGE);
  if (command === "fetch") return print(await fetchChart((url, init) => fetch(url, init), arg!));
  if (command === "page") return print(await fetchPublicPage((url, init) => fetch(url, init), arg!).then(({ html: _, ...page }) => page));
  if (command === "word") {
    const hits = trendHistory(dir, localDate(new Date())).filter((r) => r.word.includes(arg!) || r.key.includes(arg!.toLowerCase()));
    return print(hits);
  }
  if (command === "diff") {
    const date = values.date ?? localDate(new Date());
    const latest = readSnapshot(dir, date, arg!) ?? fail(`${date} 没有 ${arg} 的快照`);
    const previous = previousSnapshot(dir, date, arg!) ?? fail(`${date} 之前没有 ${arg} 的快照`);
    return print({ key: latest.key, date, ...diffSnapshots(latest, previous) });
  }
  fail(USAGE);
}

main().catch((error: unknown) => {
  if (error instanceof RadarError) fail(JSON.stringify({ code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) }));
  fail(error instanceof Error ? error.stack ?? error.message : String(error));
});

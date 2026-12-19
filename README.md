# 市场雷达：公开榜单每日快照

这个目录是一个可以单独使用的模块：读取网文平台的公开榜单，每天存一份快照，并和上一份快照对比，告诉你谁新上榜、谁掉榜、谁名次变了。

- **零依赖**：只用 Node 自带的模块，不需要 `npm install`。
- **Node 24 及以上**：直接运行 `.ts` 文件（Node 自带去类型）。
- **不需要任何 API key，不调用大模型**。分析报告、深度调研、套进作品卡片这些步骤在 Arc Next 应用里（`src/engine/market/`），本模块只管“抓 + 存 + 比”。

## 只拉这个模块

GitHub 上有一个只放这个模块的分支 `radar`（由主分支里的 `arc-next/modules/radar` 自动拆出），克隆它就只有雷达：

```bash
git clone --branch radar --single-branch https://github.com/GGbondhzh/Arc.git arc-radar
cd arc-radar
node cli.ts list
```

之后更新：在 `arc-radar` 目录里 `git pull`。

## 命令

| 命令 | 作用 |
|---|---|
| `node cli.ts list` | 列出全部榜单 key（纵横、七猫、晋江各 1 个，番茄 4 个榜 × 各分类共 74 个） |
| `node cli.ts daily [--out 目录] [--only k1,k2] [--force] [--pause 毫秒]` | 抓今天的快照并和之前最近一份对比，汇总 JSON 打到标准输出，逐条进度打到标准错误 |
| `node cli.ts fetch <key>` | 读一个榜单，打印 JSON，不落盘 |
| `node cli.ts diff <key> [--out 目录] [--date YYYY-MM-DD]` | 对比某天的快照和它之前最近的一份 |
| `node cli.ts page <url>` | 打开一个公开页面，打印提取后的正文 |

- `--out`：快照目录，默认取环境变量 `ARC_RADAR_DIR`，否则是当前目录下的 `radar-data/`。
- `--only`：只抓这些榜单。可以写完整 key（`fanqie-male-read:539`），也可以写榜单 id（`fanqie-male-read`），后者会展开成这个榜单的全部分类。不写就抓全部 77 个。
- `--force`：今天已经抓过也重新抓（默认同一榜单每天只抓一次）。
- `--pause`：连续读同一个网站时每次之间等多少毫秒，默认 1500。
- 退出码：`0` 全部成功（或今天已抓过）；`2` 部分榜单失败；`1` 用法错误或全部失败。

## 输出目录

```
radar-data/
  latest.json                    {"date": "2026-12-19", "summary": "2026-12-19/summary.json"}
  2026-12-19/
    summary.json                 当天汇总：每个榜单的状态、条数、失败原因、和上一份的对比
    zongheng-default.json        一个榜单一份快照
    fanqie-male-read--539.json   key 里的冒号换成 --
```

快照（`version: 1`）：

```json
{
  "version": 1, "key": "jinjiang-month", "platform": "晋江", "label": "月度排行榜",
  "url": "https://www.jjwxc.net/topten.php?orderstr=5", "date": "2026-12-19", "fetchedAt": "2026-12-19T07:00:03.120Z",
  "windowEnd": null, "notes": ["晋江月榜按作品积分排序，页面没有写统计截止时间"],
  "entries": [{ "rank": 1, "title": "…", "author": "…", "category": "…", "words": "连载 134699字", "metric": "积分 …", "blurb": "…" }],
  "text": "榜单的纯文字版，适合直接交给模型读"
}
```

`summary.json` 里每个榜单：

```json
{
  "key": "zongheng-default", "platform": "纵横", "label": "人气榜单", "status": "fetched",
  "entries": 40, "file": "2026-12-19/zongheng-default.json", "error": null,
  "diff": { "previousDate": "2026-12-18", "named": true, "entered": [], "dropped": [], "movers": [], "slots": [], "notes": [] }
}
```

- `status`：`fetched` 今天新抓的，`cached` 今天已经抓过、沿用，`failed` 失败。
- `error.reason`：`network` 连不上，`robots_disallow` / `robots_blocked` 网站不让程序读，`challenge` 遇到验证页，`parse_failed` 页面改版读不出榜单，等等。失败就记下来，不重试、不绕过。
- `diff`：没有更早的快照时为 `null`。番茄的书名被网站用特殊字体隐藏，不破解，所以番茄的 `named` 是 `false`，只按名次对比在读人数和状态（`slots`）。

## 给每天跑它的 agent

1. 每天跑一次：`node cli.ts daily --out <固定目录>`。同一天重复跑不会重复请求网站。
2. 读 `<目录>/latest.json` 找到当天的 `summary.json`；要看榜单原文就读对应快照的 `text` 或 `entries`。
3. 退出码是 `2` 时，`summary.json` 里 `status: "failed"` 的榜单写了原因；七猫偶尔会 `network` 失败，第二天再试即可，不要加大频率。
4. 不要改 `USER_AGENT`、不要去掉 robots 检查和每个网站之间的停顿，不要加起点（起点不做）。

用 cron 每天早上 8 点跑：

```cron
0 8 * * * cd /path/to/arc-next/modules/radar && /usr/local/bin/node cli.ts daily --out "$HOME/radar-data" >> "$HOME/radar-data/cron.log" 2>&1
```

## 在代码里用

```ts
import { runDaily, fetchChart, listCharts, diffEntries } from "./src/index.ts";

const summary = await runDaily({ dir: "/data/radar", keys: ["jinjiang-month", "fanqie-female-new"] });
```

## 规则

- 只读 `src/charts.ts` 白名单里的公开榜单页面；每个网站先读 robots.txt，一次运行里同一网站的 robots 只读一次。
- 遇到验证页、需要登录、空页面就停下记为失败，不绕过。
- 只存提取后的文字和结构化条目，不存整页 HTML。
- 新增榜单：在 `src/charts.ts` 的 `CHARTS` 加一项并写解析函数，把真实页面裁剪成 `tests/fixtures/*.html`，在 `tests/radar.test.ts` 加解析测试。测试用 vitest：在完整仓库的 `arc-next/` 下 `npm test`，或在单独的 `radar` 分支里 `npx vitest run`。

许可证：GNU AGPL-3.0-only，全文见 `LICENSE`。

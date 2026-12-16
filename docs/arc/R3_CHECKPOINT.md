# R3 接力检查点（2026-12-16 19:00 · 待 21:00 Claude 额度恢复后执行盲比）

> 编写：agy（接力整合验证与盲比准备）。未调用任何真实模型，未触碰试写账本（账本仍为 670,977 / 2,000,000）。

## 常驻规则：汇报末尾带套餐额度（用户 2026-12-16 21:47 要求）
每次汇报（阶段完成、检查点、接力交接）末尾都写：五小时窗口剩余百分比和恢复时间、周额度剩余百分比。查不到的明说查不到，不估。Muse 据此调度两个 agent。后续新任务同样执行。
- Claude 查法（不耗 token）：`claude -p "/usage" --output-format json --no-session-persistence`，输出的是“已用”，剩余 = 100% − 已用。
- 最近一次（Claude，2026-12-16 21:48）：五小时窗口剩 43%，12-17 02:00 恢复；周额度剩 50%，12-19 22:00 恢复（上海时间）。

## 1. 已完成（R3 整合验证与回归）

- **代码基线**：引擎 `2d29080b` + 界面 `12e27ec2`（加本检查点微修侧栏 `累计额度` 不换行）。
- **构建与全量单测**：
  - `npm run typecheck`：0 errors
  - `npm run build`：通过
  - `npm test`：**10 文件 143/143 全通过**（含 `review.test.ts` 20、`jobs.test.ts` 19、`jobs-crash.test.ts` 1、`ui-r1.test.ts` 9）
  - `npm run smoke`（3 轮强杀与重启）：**`smoke ok`**，第 2 轮 `revise` 强杀后完整跑完 `localize → plan → draft → revise:unknown → revise:ok → extract → review.{character,hook,timeline,style}`。
- **真实 Electron App 脚本模型闭环验证（`ARC_NEXT_SCRIPTED=1`）**：
  1. **设置页**：修改语言为 `zh`、四路核验后端为 `agy`、事实抽取档位为 `medium` → `settings.set` 真实落库；一键「恢复契约默认分工」正常恢复 `en-zh` + 8 阶段默认值。
  2. **预算拦截回归**：将单次调用上限设为 `5000` 并启动《死当》建书任务 → 调用前即被拦截（`status: "failed"`, `[BUDGET] 这次调用最多 16975 token，超过单次上限 5000，没有发出`，Trace 状态 `refused`，计费 `0`）；恢复默认上限后点击「继续任务」无缝续跑并生成建书提案。
  3. **四路并行核验 + 3 章闭环 + 篇幅回归**：《死当》建书确认（`r1`）→ 连续写 3 章（`targetChars=1200`）→ 每章均产出 4 路核验结果（`character / hook / timeline / style`）与带 `effort` 的调用 Trace → 逐章确认落盘至 `r4`（3 章实测字数 `966 / 1,215 / 965`）。
- **视觉实拍截图**（均已人工核验）：
  - `docs/arc/screenshots/arc-next-r3-live-budget-block.png`（单次上限 5000 拦截 `[BUDGET]`）
  - `docs/arc/screenshots/arc-next-r3-live-settings.png`（8 阶段模型表与三级预算）
  - `docs/arc/screenshots/arc-next-r3-live-review.png`（12 步骤 + 8 次带 `effort` 调用 Trace + 四路核验）
  - `docs/arc/screenshots/arc-next-r3-live-chapters-3ch.png`（3 章落盘《死当》r4）
- **契约一致性检查**：引擎 `2d29080b` 与界面 `12e27ec2` 完全对齐，未发现引擎侧缺陷；仅修复一处界面侧小问题（侧栏 `累计额度` 在 6 位数时换行）。

## 2. 盲比已就绪资源

- **共同前提与三章方向**：`arc-next/trials/r3-brief.json`（已同步副本至 `~/Desktop/AI Agent 学习/r3-blind/inputs/r3-brief.json`）
  - 书名：《死当》（60 章规划，每章目标 2500 字）
  - 主角：民国十六年江城老当铺学徒陆知微（第三人称有限视角、无鬼神、识物记账查案）
- **桌面盲评目录已建好**：`~/Desktop/AI Agent 学习/r3-blind/`
  - `盲评稿/`（待 21:00 后写入打乱编号的 6 篇纯正文）
  - `封存-揭晓前勿看/`（待 21:00 后写入 `mapping.json`、`raw-new/`、`raw-old/`、`stats.md`）
  - `inputs/r3-brief.json`、`README.md`（含评分表与 R3 止损规则）
- **18:34 中断现场**：`arc-next/trials/results/r3/foundation.json` 记录了 `j-7e8960fa-...` 在 `foundation.frame` 触发 `RATE_LIMITED`（`resets 9pm Asia/Shanghai`，`outcomeUnknown: false`）。21:00 后可直接用新空数据目录重跑，或对原测试数据目录执行 `resume`。

## 3. 21:00（Asia/Shanghai）Claude 恢复后直接执行清单

### 步骤 A：新版 `arc-next` 真实 App 内建书 + 3 章（默认分工：`en-zh` + 写章 `claude medium`）
使用已写好的点击驱动 `arc-next/trials/app-book.ts`（不设 `ARC_NEXT_SCRIPTED`，走真实 `claude` 套餐后端）：

```bash
cd ~/Arc/arc-next
DATA_DIR=$(mktemp -d /tmp/arc-next-r3-new-XXXXXX)
OUT_DIR=~/Arc/arc-next/trials/results/r3-live

# 1) 调高当天上限（防 3 章+建书触及默认 60 万/天上限，保留默认分阶段分工与 en-zh）
node trials/app-book.ts "$DATA_DIR" "$OUT_DIR" settings 1200000

# 2) 建书任务 → 确认（r1）
node trials/app-book.ts "$DATA_DIR" "$OUT_DIR" foundation
node trials/app-book.ts "$DATA_DIR" "$OUT_DIR" confirm

# 3) 连续写 3 章并逐章确认（如遇阻断需写理由则 confirm "理由"；如中断则先 resume）
node trials/app-book.ts "$DATA_DIR" "$OUT_DIR" chapter 1
node trials/app-book.ts "$DATA_DIR" "$OUT_DIR" confirm
node trials/app-book.ts "$DATA_DIR" "$OUT_DIR" chapter 2
node trials/app-book.ts "$DATA_DIR" "$OUT_DIR" confirm
node trials/app-book.ts "$DATA_DIR" "$OUT_DIR" chapter 3
node trials/app-book.ts "$DATA_DIR" "$OUT_DIR" confirm
```

### 步骤 B：旧版 Arc 同前提 3 章（一次性副本，不动旧版代码）
在临时空目录初始化一本与 `r3-brief.json` 同前提的旧版书目（写入最小 `inkos.json` + `.inkos/arc-model.json` `{ "backend": "claude-cli", "model": "opus", "effort": "medium" }` + `works/dead-pawn/source/arc-truth.json` 含相同前提与三章方向），逐章调用旧版 CLI：

```bash
cd ~/Arc
OLD_ROOT=$(mktemp -d /tmp/arc-old-r3-XXXXXX)
# （初始化 $OLD_ROOT 的 inkos.json、.inkos/arc-model.json 与 works/dead-pawn/source/arc-truth.json 后执行：）
for n in 1 2 3; do
  node packages/cli/dist/index.js arc chapter "$n" --root "$OLD_ROOT" --book dead-pawn --real-model --backend claude-cli
  node packages/cli/dist/index.js arc decide "$n" confirm --root "$OLD_ROOT" --book dead-pawn
done
```
> 注意：旧版调用的 token 需手动补记一次到 `arc-next` 共享账本（新版 `arc-next` 已自动记账，切勿重复记入）。

### 步骤 C：生成盲评稿与 R3 报告
1. 将新旧两版 3 章正文统一排版（仅统一标题/空行/引号，不改正文），每章独立随机分配 `A`/`B`，写入 `~/Desktop/AI Agent 学习/r3-blind/盲评稿/ch{1,2,3}-{A,B}.md`。
2. 将映射 `mapping.json`、原始稿与 token/字数/抽取改动统计封存到 `~/Desktop/AI Agent 学习/r3-blind/封存-揭晓前勿看/`。
3. 编写 `docs/arc/R3_REPORT.md`（附实测 token、耗时、四路核验表现、止损检查项，等待用户完成盲评后揭晓）。


## 4. 常驻汇报规则（2026-12-16 21:47 用户要求）
- 以后每次汇报（阶段完成、检查点、接力交接）末尾均附带本 agent 套餐额度剩余：五小时窗口剩余百分比与恢复时间、周额度剩余百分比。
- 查询命令：`agy usage`（若查询报错或字段缺失，如实说明查不到与原始报错，**绝不估算、不重试刷请求**）。

- **测试模型档位规则（2026-12-16 22:25 用户要求）**：凡是测试、冒烟、试写验证类调用，优先用 `deepseek-flash`（API 已接通后）或等价低档，不用 `v4-pro` / `opus` 高档烧额度；正式创作的默认分工不变。API 后端接好后，真实冒烟仅用作者本机填的 key 跑 `flash` 一章验证用量与金额记账即可，不要多跑。

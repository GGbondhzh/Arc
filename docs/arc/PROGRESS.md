# Arc 阶段进度（仓库正本）

> **文档归属**：仓库正本（`~/Arc/docs/arc/PROGRESS.md`）；桌面副本为 `~/Desktop/AI Agent 学习/Arc进度.md`。修改以本文件为准。
> **更新日期**：2026-12-18。后续规划与待拍板项见 [`ROADMAP.md`](./ROADMAP.md)。

## 当前总览（R0–R5 实测里程碑速查）

| 阶段 | 状态 | 核心交付与实测数据 | 报告与日期 |
|---|---|---|---|
| 阶段 A–Q（旧魔改版） | **已冻结** | `packages/core/src/arc/` + Studio + `Arc.app`；仅作对照与回滚，R0 起不再改动 | `PACKAGING.md`（2026-12-16） |
| R0 | **已完成** | `arc-next/` 骨架 + 21 Skill SHA-256 + claude 53/53、并发 20/20；39 项测试双 Node 通过 | [`R0_REPORT.md`](./R0_REPORT.md)（2026-12-16） |
| R1 | **已完成** | 版本化事实库 + 触发器 + HITL 同事务确认/撤销；81 强杀点×2 + 200 轮随机强杀 0 损坏；90/90 | [`R1_REPORT.md`](./R1_REPORT.md)（2026-12-16） |
| R2 | **已完成** | 可恢复写作链路 + 引用版本失效 + 四级预算熔断；103 强杀点×2 续跑一致；120/120 | [`R2_REPORT.md`](./R2_REPORT.md)（2026-12-16） |
| R3 | **已完成** | 四路并行核验 + 分阶段模型/语言 + 8 页 UI；《死当》3 章盲评 **新版 2:1 胜出**；套餐 1,282,918/2,000,000 | [`R3_REPORT.md`](./R3_REPORT.md)（2026-12-16） |
| API + R4 | **已完成（Judge 待补样本）** | DeepSeek/Gemini API + 钥匙串隔离 + 资料压缩（20,000 上限）+ 40 例评测（安全集 36/36、留出 8/8）+ 受限 RSI 拒绝退化补丁；双 Node 202/202 | [`R4_REPORT.md`](./R4_REPORT.md)（2026-12-16） |
| R5 | **已完成** | `.dmg`（135 MB）实机验收；《死当》`deepseek-flash/low` 连续 10 章（24,347 字，成稿 ¥3.8082，0 硬冲突，0 套餐消耗，重启/撤销/重确认逐字一致）；新版四件套回填 | [`R5_REPORT.md`](./R5_REPORT.md)（2026-12-17） |
| R5 收官后加固 | **已完成** | 稳定本地证书 `Arc Next Local Signing`（`8509bb3e`）、Helper `LSBackgroundOnly=true`（`77577c23`、`e46a094f`）、市场雷达方案（`731c81d7`）、文档自包含重组（2026-12-18） | `git log` / [`ROADMAP.md`](./ROADMAP.md)（2026-12-17–18） |

---

## 阶段 A–C（旧魔改版历史记录，已冻结）

- 阶段 A：架构映射 `docs/arc/ARCHITECTURE_MAPPING.md`
- 阶段 B：核心闭环 `packages/core/src/arc/`（d68041d1）
- 阶段 C：合并 UI 分支 arc/ui-liquid-glass（af11c907 → merge d377e3a5）；三篇文档：
  - `docs/arc/Arc项目解析.md`
  - `docs/arc/Arc架构与面试深度QA指南.md`
  - `docs/arc/Arc评测体系与RSI QA.md`
- 合并后：build / typecheck / test 通过（core 849、studio 311、cli 88），arc:eval 13/13，arc:demo 3 章通过。
- 未完成：真实模型适配器；接入上游 runner / Studio API；Node 22 / pnpm 正式安装待用户决定。

## 常驻规则：汇报末尾带套餐额度（用户 2026-12-16 21:47 要求）
每次汇报（阶段完成、检查点、接力交接）末尾都写：五小时窗口剩余百分比和恢复时间、周额度剩余百分比。查不到的明说查不到，不估。Muse 据此调度两个 agent。后续新任务同样执行。
- Claude 查法（不耗 token）：`claude -p "/usage" --output-format json --no-session-persistence`，输出的是“已用”，剩余 = 100% − 已用。
- 最近一次（Claude，2026-12-16 21:48）：五小时窗口剩 43%，12-17 02:00 恢复；周额度剩 50%，12-19 22:00 恢复（上海时间）。

## 阶段 D（Studio API 接 Arc）检查点
- [x] D1 core：`arc/inspect.ts`（listChapterJobs / previewTruthOpsDiff / checkRevertEligibility / draftWordCount）；`continueAfterAuthorDecision` + `NO_MODEL`（作者决策后无模型推进 job）；STALE / NOT_LATEST 错误补 details
- [x] D2 studio：`packages/studio/src/api/arc-routes.ts` 端点 + 在 server.ts 注册（`registerArcRoutes`，`createStudioServer` 的 overrides 可注入 `arcModel`）；studio typecheck 通过（需要先 build core，因为 studio 读的是 core/dist）
- [x] D3 API 测试 `packages/studio/src/__tests__/arc-api.test.ts`，8/8 通过；demo 书目录改成和 Studio 一致：`<root>/works/<id>/source`
- [x] D4 契约文档 §5 写入实现对照与修正
- 阶段 D 验收（2026-12-16）：build / typecheck / test 全部通过（core 849、studio 319（含 Arc API 8 个）、cli 88），arc:eval 13/13，arc:demo 3 章通过。
- 给 agy 的接手提示：前端按契约 §2 + §5 对接；联调数据用 `node packages/cli/dist/index.js arc demo --dir <空目录>` 生成，然后用该目录作为 Studio 项目根（书 id `ember-sect`）。

## 阶段 E 检查点
- [x] E1 合并 arc/ui-liquid-glass `e0e60572` → merge `674fca81`，无冲突（契约 §5 保留）
- [x] E2 合并后验收：build / typecheck / test 通过（core 849，studio 50 文件 / 325 用例，其中 Arc API 8 个 + 前端 arc-api 6 个；cli 88），arc:eval 13/13，arc:demo 3 章通过
- [x] E3 真数据截图 `docs/arc/screenshots/arc-e-live.png`：demo 目录（新增 inkos.json + Work 清单 + book.json）作为 Studio 项目根，端口 4580，截完已关闭服务
- [x] E4 三篇文档 + 契约更新（Studio API 已接、端点清单、阶段 E 实测数字），桌面副本已同步
- 阶段 E 最终实测：core 849、studio 50 / 326、cli 88，arc:eval 13/13，arc:demo 3 章通过

## 阶段 F（真实模型适配器）检查点
- [x] F0 合入 agy 计划 `docs/arc/MODEL_ADAPTER_PLAN.md`（merge `94b5f0c9`）
- [x] F1 core `arc/llm-adapter.ts`：`createInkOSArcModel`（正文 + 结构化抽取两步，zod 校验，1 次修复重试；失败时设 `extractionError`，审计报 blocker `extraction_failed`，不会落盘）、`resolveArcModelForProject`（复用上游 loadProjectConfig / createLLMClient / chatCompletion；没有配置返回 undefined）、错误映射（RATE_LIMITED / TIMEOUT / CONTEXT_EXCEEDED / UNAVAILABLE / FAILED）、`redactSecretLikeText`。测试 `src/__tests__/arc-llm-adapter.test.ts` 9 个（计划原定放 `src/arc/__tests__/`，但 vitest 只收 `src/__tests__/`，所以放在这里）
- [x] F2 Studio：没有注入模型时默认用 `resolveArcModelForProject(projectRoot)`；新增 `POST chapters/:n/run`（只能从下一章开始，否则 409 `ARC_CHAPTER_OUT_OF_ORDER`）；新增错误码映射：RATE_LIMITED 429 / TIMEOUT 504 / CONTEXT_EXCEEDED 422 / MODEL_FAILED 502 / STAGE_FAILED 502。API 测试 11 个
- [x] F3 CLI：`inkos arc chapter <n> [--root] [--book] [--real-model] [--max-tokens] [--resume-halted]`、`inkos arc decide <n> confirm|reject [--override] [--note]`；默认用脚本化模型，`--real-model` 显式开启；没有配置时报 ARC_MODEL_UNAVAILABLE（已实测）
- [x] F4 三篇文档、契约 §5.1、进度已更新（真实模型适配器已实现，但没有用真实密钥冒烟）
- 阶段 F 实测：build / typecheck / test 全部通过（core 149 文件 / 858，studio 50 / 328，cli 24 / 88），arc:eval 13/13，arc:demo 3 章通过

## 阶段 I（合并 + 验收）检查点
- [x] I1 合并 arc/ui-liquid-glass（fc881999 前端误导小修、57dd8630 自动刷新、0dd8ca3c runner 计划）→ merge `8fb373bb`，无冲突；MODEL_ADAPTER_PLAN 阶段 F 已合并过，没有重复
- [x] I2 验收：install / build / typecheck / test 全部通过（core 149 / 858，studio 51 / 339，cli 24 / 88）；arc:eval 13/13；arc:demo 3 章通过。Studio Arc 相关：API 11 + arc-api 9 + arc-polling 8
- [x] I3 三篇文档、契约 #13、进度已更新：自动刷新已做（轮询）、runner 计划已写但未实施、真实模型适配器已接但未用真实密钥测；桌面已同步

## 阶段 J（接入上游 runner：Arc 写章关卡）检查点
- 方案：按 RUNNER_INTEGRATION_PLAN 推荐的方案 A（在 Studio 入口分流，零改动 `runner.ts`）。安全调整：旧的 `/write-next` **不按真相文件是否存在自动分流**，只有请求体显式带 `mode:"arc"` 才走 Arc，默认行为完全不变
- [x] J1 `POST /api/v1/books/:id/arc/chapters/write-next`（默认异步 202 + write:start/complete/error 事件，事件带 mode:"arc"；`?sync=true` 同步返回 { job, proposal }）；书级防重入锁（run / resume / write-next 共用，运行中再触发返回 409 `ARC_JOB_RUNNING`）；旧 `/write-next` 支持 `mode:"arc"` 分流
- [x] J2 流程测试 `packages/studio/src/__tests__/arc-write-gate.flow.test.ts` 5/5：Arc 模式确认前不落盘、确认后落盘、人工改过后撤销返回 409；旧 `/write-next` 带 `mode:"arc"` 时异步 202；不带 mode 时走上游路径（测试环境下上游报 LLM_CONFIG_ERROR，证明没有进入 Arc），Arc 状态零变化；并发返回 409；没有模型返回 503
- [x] J3 验收：build / typecheck / test / test:flows 全部通过（test：core 149 / 858，studio 52 / 344，cli 24 / 88；flows：core 45 / 193，studio 9 / 20，cli 2 / 11）；arc:eval 13/13；arc:demo 3 章通过；文档、契约 §5.2、桌面已同步

## 阶段 L（评测后端 + 真实 Judge）检查点
- [x] L1 合并 arc/ui-liquid-glass（1d088922 前端 Arc 写章入口、a14ce636 EVAL_PANEL_PLAN）→ merge `14801b43`，无冲突；验收：build / typecheck / test 通过（core 149 / 858，studio 52 / 345，cli 24 / 88），arc:eval 13/13，arc:demo 通过
- [x] L2 core `arc/eval/store.ts`（`<root>/.inkos/arc-eval/`：regression.json、runs/index.json + runs/<id>.json、rsi-state.json；只有晋级且显式 apply 才改动生效配置）；`rsi.ts` 新增 `editablePatchPaths()` 和 `LOCKED_SURFACES`
- [x] L3 core `arc/eval/llm-judge.ts`（`createLLMJudge`：temperature 0，校验 JSON 结构，失败修复 1 次，仍失败抛 ARC_JUDGE_OUTPUT_INVALID）；`runConsistencyEval` 把 Judge 出错记为 `judge.error=true` 并写入 `judgeErrors`：该用例判为不通过、不冒充通过，也不写进回归集；`llm-adapter.ts` 拆出 `resolveArcCompleterForProject`。测试 `arc-judge-store.test.ts` 7 个（mock 上游，没有用真实密钥测过）
- [x] L4 studio `packages/studio/src/api/arc-eval-routes.ts` 6 个端点（run / history / runs/:id / regressions / rsi / rsi/evaluate）；judgeMode 只能是 none / fake / llm，llm 在没有模型时返回 503；RSI 生效配置已接进章节任务（auditConfig / settingSearchLimit / promptSuffix）。测试 `arc-eval-api.test.ts` 5 个
- [x] L5 三篇文档、契约 §5.3、桌面已同步
- 阶段 L 实测：build / typecheck / test / test:flows 全部通过（test：core 150 / 865，studio 53 / 350，cli 24 / 88；flows：core 193，studio 20，cli 11）；arc:eval 13/13；arc:demo 通过

## 阶段 N（收官）检查点
- [x] N1 合并 arc/ui-liquid-glass（9ff924e4 评测面板、8b940c27 学习与演示讲法）→ merge `709e8553`，无冲突；`Arc学习与演示讲法.md` 已复制到桌面
- [x] N2 SSE：复用现有 broadcast 总线，Arc 路由和评测路由在状态变化时发出 `arc:job:updated / arc:job:progress / arc:proposal:updated / arc:truth:updated / arc:eval:run / arc:rsi:decision`；新增过滤端点 `GET /api/v1/arc/events?bookId=`；测试 `arc-events.test.ts` 2 个（含端到端读取 SSE 流、按书过滤）；契约 §5.4
- [x] N3 最终验收：install / build / typecheck / test / test:flows 全部通过（test：core 150 / 865，studio 55 / 356，cli 24 / 88；flows：core 45 / 193，studio 9 / 20，cli 2 / 11）；arc:eval 13/13；arc:demo 通过。截图 `docs/arc/screenshots/arc-final.png`（工作台真数据）、`arc-final-eval.png`（评测面板真数据：2 次运行，13/13），Studio 跑在 4580 端口，截完已关闭
- [x] N4 三篇文档、契约 §5.4、讲法文档末尾校对注、桌面已最终同步
- 最终：合并 agy SSE 前端 f3d8000b（merge `67cdce60`），SSE 前后端已接通（前端订阅 `/api/v1/arc/events`，轮询兜底）；build / typecheck / test 通过（core 150 / 865，studio 56 / 360，cli 24 / 88）

## 阶段 P（套餐额度真实模型冒烟）检查点
- [x] P1 摸底：上游 provider 只有 HTTP API 类型（anthropic / openai / custom + 各家端点；Copilot 需要 OAuth token），**没有** Claude Code / 本地 CLI 订阅类型，所以给 Arc 加本地 CLI 适配器
- [x] P1 实测本机 `claude` 2.1.333 无头模式：`-p --output-format json --model opus --effort medium --tools "" --no-session-persistence --strict-mcp-config --system-prompt ...`
  - 子进程已登录（剥离 CLAUDECODE / CLAUDE_CODE_* 等会话环境变量后依然成功，说明登录态来自本机用户凭据存储，用户自己启动 Studio 同样可用）
  - 实际模型 `claude-opus-5-5`；JSON 带 `usage`（input / output / cache_creation / cache_read）、`duration_ms`、`total_cost_usd`（这是按 API 价格的估算，套餐不按这个计费）
  - 探针：最小调用 4.1s / 2.5s；自定义 system prompt 时缓存创建约 1k token（默认约 7k）
  - CLI 没有 temperature 参数：抽取和 Judge 的 “temperature 0” 在 CLI 后端下无法保证
- [x] P2 `arc/cli-adapter.ts`：`createClaudeCliCompleter`（无头、无工具、不起 MCP、不保存会话、在临时空目录运行、剥离会话环境变量、从 JSON usage 回填 token、错误映射并脱敏）；后端选择：`.inkos/arc-model.json` `{backend:"claude-cli", model, effort}` 或环境变量 `ARC_MODEL_BACKEND`；CLI `arc chapter --real-model --backend claude-cli`。测试 `arc-cli-adapter.test.ts` 6 个（mock 子进程）
- [x] P3 一次性副本冒烟（证据 `docs/arc/SMOKE_CLAUDE_CLI.md`）：第 4 章真实模型跑完，耗时 85.2s，token 合计 14128，审计 pass，停在 await_author；确认前没有任何落盘；在副本里确认后 revision 3→4、章节文件 9553 字节
- [x] P3b 真实 LLM Judge 跑 13 例（CLI 后端）：5/13 通过，0 次 Judge 出错，87.8s，token 12770/3820；否决主要因为伏笔截止章的语义分歧，要做校准（不改样例迁就结果）
- [x] P4 文档：三篇文档按实测更新（套餐后端冒烟、Judge 5/13、启用方式、与 API Key 方式的区别），新增 `SMOKE_CLAUDE_CLI.md`；验收：build / typecheck / test 通过（core 151 / 871，studio 56 / 360，cli 24 / 88），arc:eval 13/13

## 阶段 Q（Mac App 打包）检查点
- [x] Q0 环境：arm64，macOS 27.2.1，已装 Xcode CLT，**没有 Rust**，磁盘剩余 347G，Node 26；有 iconutil / sips / hdiutil / codesign
- 方案：**Electron**。没有 Rust，Tauri 需要 Rust 工具链加 Node sidecar；Studio 是 Node/Hono 服务加已构建的前端，Electron 用 `ELECTRON_RUN_AS_NODE` 把服务作为子进程跑起来最直接
- 布局：`apps/desktop/`（独立 npm 包，不进 pnpm workspace，不改根 lockfile）；用 esbuild 把服务打成单个 bundle，`@electron/packager` 生成 .app，hdiutil 打 dmg，codesign ad-hoc 签名
- [x] Q1 桌面壳 `apps/desktop`：electron 45.5.0（自带 Node 24.22.3，`node:sqlite` 可用）、esbuild 打包服务（13M）、`main.cjs`（单实例、空闲端口只绑 127.0.0.1、登录 shell PATH 探测加常见目录、健康检查、菜单、退出时 SIGTERM→3s→SIGKILL）、`server-entry.mjs`（首次启动生成 demo 书，并写入默认的 `.inkos/arc-model.json` claude-cli opus/medium）。在 Electron Node 下单独实测：books 200、skills 21、首页 200、model/status ready（claude 2.1.333）。注：npm 默认不跑依赖安装脚本，electron / esbuild 的 install.js 是手动执行的
- [x] Q2 core `probeClaudeCli` / `probeArcModelBackend` + Studio `GET /api/v1/arc/model/status`（只跑 `claude --version`，不消耗额度、不读密钥）；测试 core +1、studio +1
- [x] Q3 图标 `apps/desktop/assets/icon.svg` → `icon.icns`（用 ArcLogo 几何做的占位图标，不是 Electron 默认图标，等 agy 素材再替换）；`scripts/package.mjs`：打包服务 + sharp darwin 预编译依赖 + @electron/packager（arm64，不用 asar）+ codesign ad-hoc + hdiutil 生成 dmg。产物：`release/Arc-darwin-arm64/Arc.app` 302M、`release/Arc-0.1.0-arm64.dmg` 144M，Signature=adhoc
- [x] Q4 实机验收（见 `docs/arc/PACKAGING.md`）：用 open 启动后服务只监听 127.0.0.1，生成了演示书真数据，model/status 显示 claude CLI 可达；退出后剩余进程 0；截图 `docs/arc/screenshots/arc-app.png`；桌面副本可以运行；回归测试：core 151 / 872，studio 56 / 361，cli 24 / 88
- 重新打包：合并 agy 横幅修复 b51856eb / 图标素材 bca20877（merge `1569d5c0`），横幅实测不再误报，退出后剩余进程 0；测试：core 872，studio 362，cli 88

## 重写计划（只有文档，没有新代码）
- [x] `docs/arc/REWRITE_PLAN.md`：保留 21 个内置 Skill 原文，只重写长篇核心，AGPL 不变；分 R0–R5
- 原有的洁净室方案（agy，`e6618e49`）原文未改，改名为 `REWRITE_PLAN_CLEANROOM.md` 作备选
- 等用户确认：许可证路线、伏笔截止语义、首版只做长篇。确认后从 R0 开始（可由 agy 接力）
- [x] 重写计划 v2：以 CRM 九项要点为骨架，本机单用户新架构（Electron + 引擎进程 + SQLite + claude/agy CLI），不兼容 InkOS 数据/接口/测试，21 个 Skill 原文保留；R0–R5，R3 后止损。上面 v1 的三个待确认项已作废，只剩“真实试写额度上限”，默认 200 万 token。等用户说“开始 R0”

## 重写 R0（完成）
- [x] `arc-next/`：Electron 外壳 + 引擎进程 + SQLite 约束 + 21 个 Skill 入库 + 额度账本 + claude CLI 适配器；39 项测试
- [x] 实测：claude 结构化 53/53 一次合格、四路并发 20/20 无限流、修复 3/3；agy 7/7。额度已用 344,628 / 2,000,000
- 报告 `docs/arc/R0_REPORT.md`，结论：可以进 R1（不需要调用真实模型）

## 重写 R1（引擎完成，界面待接入）
- [x] 契约先行 `a67dc102`、`abf65bb6`；引擎 `26f9fa14`（版本化事实、提案、撤销、作者偏好、工具分级、一致性检查、备份）
- [x] 强杀测试 `85720b99`：10 种操作 81 个强杀点 × 2 个运行时，无中间状态；随机强杀 100 轮 × 2，已回复的提交 0 丢失；测试 90/90（其中 8 项是界面 mock 测试）
- [x] 真实 App 冒烟：闭环 + 途中强杀引擎后自动恢复
- [ ] agy：界面现在是 mock（`16449c26`），按 `arc-next/docs/UI_CONTRACT.md` 的“待接入”清单接真实接口
- 报告 `docs/arc/R1_REPORT.md`，结论：引擎可以进 R2；没有调用真实模型，额度仍为 344,628 / 2,000,000

## 重写 R2（引擎完成，界面待接入）
- [x] R1 界面已由 agy 接入真实接口 `a07d54fd`
- [x] 契约 `f691629d`；引擎 `7d25a8f3`（建书与四个写作步骤、上下文与引用、可恢复任务、四级预算、agy 适配器）；改进与试跑 `1860db7f`
- [x] 验收：脚本模型建书 + 3 章；写一章 103 个强杀点 × 2 个运行时全部续跑成功；超预算的请求不发出；测试 120/120
- [x] 真实试跑：建书 40,500，第 1 章 81,579，第 2 章 58,244 token
- [ ] agy：建书、写章、继续/放弃、设置接真实接口，对照表在 `arc-next/docs/UI_CONTRACT.md` 末尾。R3 验收的前提
- 额度 670,977 / 2,000,000（含补记的英文实验 128,513，不要再次补记）
- 报告 `docs/arc/R2_REPORT.md`，结论：可以进 R3；R3 写完 3 章后盲比

## 重写 R3（已写完，等盲评 · 检查点见 `docs/arc/R3_CHECKPOINT.md`）
- [x] 契约 `975b97f9`；界面（agy）`12e27ec2`；引擎 `2d29080b`（分阶段后端/档位、写作语言默认 `en-zh` + 中文术语表、规则核验、四路并行语义核验、按段修订；两种 Node 各 143/143，build 与 App 冒烟通过）
- [x] 整合与回归验证（agy，脚本模型 `ARC_NEXT_SCRIPTED=1`）：真实 Electron App 走通设置页分阶段表改档位与语言切换、单次上限 5000 `[BUDGET]` 拦截后调高续跑、《死当》建书 → 写 3 章（四路核验 + 带 `effort` Trace + 篇幅 `966/1215/965` 字）→ 提案逐章确认落盘（`r4`）；盲评目录 `~/Desktop/AI Agent 学习/r3-blind/` 与 21:00 执行清单已就绪
- [x] 真实 App 内《死当》建书 + 3 章并逐章确认（r4）：建书 36,579，三章 114,631 / 120,803 / 127,042 token
- [x] 旧版同设定 3 章（一次性副本），132,917 token，已补记账本，不要再记
- [x] 试写中修复：`eba935f4`（资料超限、当天上限排队、物品误报）、`a554de1b`（人物背景不再被近况冲掉）；两种 Node 各 147/147
- [x] 盲评稿 6 篇 `~/Desktop/AI Agent 学习/r3-blind/盲评稿/`，映射封存；报告 `docs/arc/R3_REPORT.md`
- [x] 盲评揭晓：新版 2:1（第 1、3 章新版，第 2 章旧版）；抽取问题用户决定不止损；批准进 R4
- 额度 1,282,918 / 2,000,000

## API 后端 + 重写 R4（真实复测完成，只差 Judge 校准 · 检查点见 `docs/arc/R4_CHECKPOINT.md`）
- [x] API 后端：契约 `2dd9893d`，引擎 `ab7517e5`，真实 App 与假 key 验证 `0097ba12`，界面（agy）`2dac62df`
- [x] R4 契约 `92243e3a`；资料压缩 `14a27cbc`，上限 14,000 → 20,000；评测、RSI、Judge 校准、抽取复测 `9f7dfa74`；两种 Node 各 199/199，App 冒烟通过（脚本答案）
- [x] flash 真实复测：写一章 ¥0.286 且记账一致；《死当》抽取背景全部保留；安全集 36/36；一轮真实 RSI，补丁被验收拒绝
- [x] 称呼识别的根因改在代码里，验收规则收紧 `25b9157f`；两种 Node 各 202/202；桌面 App 已更新
- [x] agy：评测页、Judge 打分、Trace 页 `567a9990`
- [ ] 作者给至少 10 个样本打分，Judge 才能校准
- 报告 `docs/arc/R4_REPORT.md`。套餐账本 1,282,918 / 2,000,000 未动，API 已结算 ¥1.46

## 重写 R5（已收官 · 报告见 `docs/arc/R5_REPORT.md`）
- [x] dmg 打包与验收（`b491c94f`）：`~/Arc/arc-next/release/Arc-Next-0.0.1-arm64.dmg` 与桌面副本（135 MB，启动 0 监听端口、干净退出 0 残留进程）
- [x] 连续 10 章耐久测试（《死当》副本，全阶段 `deepseek-flash / low`，上下文 20,000）：第 4–13 章全部落盘（24,347 字，均 2,435 字/章），修订号 `r4 → r14` 连续递增，实体 191；10 章成稿 ¥3.8082（均 ¥0.3808/章），含 4 次断连/重启重试总增量 ¥4.2967，当日总计 ¥5.4791，套餐账本 `1,282,918 / 2,000,000` 零变动；重启一致 + 撤销（`r14→r15`）+ 重确认（`r15→r16`）正文逐字一致、`problems=[]`
- [x] 演示脚本与三篇新版文档写入 `docs/arc/` 并同步至 `~/Desktop/AI Agent 学习/`（`*_新版.md`，已回填 10 章实测数据，不覆盖旧版）
- [x] 双 Node 全量回归各 202/202、`typecheck`、`build` 通过；`R5_REPORT.md` 已同步桌面（commit `c798b843`，2026-12-17）

## R5 收官后加固与文档重组（2026-12-17 – 2026-12-18）
- [x] 稳定本地签名证书：`8509bb3e` 切换至 `Arc Next Local Signing`（见 `arc-next/docs/SIGNING.md`），根治重打包钥匙串弹窗
- [x] Electron Helper 后台属性：`77577c23`（`arc-next`）与 `e46a094f`（旧版 `apps/desktop`）为 Helper 子应用写入 `LSBackgroundOnly=true`
- [x] 市场雷达设计方案：`731c81d7` 新增 `docs/arc/Arc市场雷达方案.md`（纯方案不改代码，含五平台 2026-12-17 实测与 §10 五项待拍板）
- [x] 仓库文档自包含重组（2026-12-18）：根 `AGENTS.md` 升级为唯一入口，确立 `docs/arc/ROADMAP.md`、`docs/arc/PROGRESS.md`、`docs/arc/Arc市场雷达方案.md`、`docs/arc/crm/*` 为仓库正本，桌面同步为副本并标明正本来源

# Arc Next 项目解析（新版 · arc-next 重写版）

> 日期：2026-12-17。分支：`arc/core`，代码目录：`arc-next/`。
> 本文档对应 **R0–R5 重写收尾版**（`Arc Next.app`），所有数字全部来自本机实测；未实现或未验证的能力如实注明。旧魔改版解析仍保留在 `Arc项目解析.md`。

---

## 0. 一句话定位

**Arc Next** 是为长篇小说创作重写的本机单用户写作 Agent（macOS 桌面应用）。它以 AI Native CRM 的九项治理要点为骨架，用 **Electron + 独立引擎进程（`utilityProcess`）+ SQLite（`node:sqlite`）+ 套餐 CLI / API 双轨模型后端** 落地完整闭环：

**SQLite 版本化事实真源 → 可恢复写章任务 → 规则先行 + 四维并行核验 → 作者确认同事务落盘 → 双层评测与受限 RSI**

铁律：**数据库守卫事实，模型只做推理与提案，作者拥有最终决策。**

---

## 1. 三层贡献边界与许可证（AGPL-3.0-only）

本项目历史上经历三个层次，对外介绍与代码归属必须严格区分：

| 层次 | 范围 | 关系与贡献边界 |
|---|---|---|
| **1. InkOS（上游开源）** | `master@9a46f831`（作者 Narcooo）；内置 21 个写作 Skill 原文（41 个 Markdown + `LICENSE`，约 89 KB） | 上游长篇写作方法论资产。`arc-next/assets/inkos-skills/` 原样保留，附来源提交与逐文件 SHA-256 哈希校验，启动时校验被改动即拒绝运行；写作方法思路（章节备忘、受保护上下文、伏笔生命周期）借鉴后全新实现，不引用上游代码 |
| **2. Arc 旧魔改版** | `packages/core/src/arc/`、`apps/desktop/`、`Arc.app` | 第一阶段在 InkOS 仓库内做的魔改，以 JSON 文件 + Hono HTTP 服务实现基础闭环（阶段 A–Q）。保留在仓库中供对照与回滚，R0–R5 未再改动 |
| **3. arc-next（本次重写）** | `arc-next/` 全部（源码 11,862 行 + 测试 2,273 行，共 14,135 行 TS/TSX） | 独立项目，不引用旧 `packages/*`。全新实现：SQLite 版本化事实库与数据库触发器、HITL 同事务确认与追加式撤销、可恢复长任务与双轨预算熔断、四维并行核验、40 例四组评测与受限 RSI、Judge 校准、Trace 时间线、Liquid Glass 桌面界面（UI 由 agy 协同完成）、macOS `.app`/`.dmg` 打包 |

- **许可证**：仓库与 `arc-next/` 整体沿用 **GNU AGPL-3.0-only**，保留上游 `LICENSE`、Narcooo 署名与来源提交 `9a46f831`；对外分发二进制时须同时提供源码。
- **对外表述原则**：架构方法学自 AI Native CRM 教学项目，写作方法层使用开源项目 InkOS 的 Skill 原文，代码由作者与 AI 编码代理协同完成，作者负责目标定义、架构取舍、人工盲评/打分与阶段验收。

---

## 2. 总体架构

```mermaid
flowchart LR
  UI["React 19 + Tailwind 4 界面<br/>8 页：工作台/新建书/章节/真相/Trace/评测/Judge/设置"]
  M["Electron 45.5 主进程<br/>窗口 / 单实例 / 钥匙串 Key 隔离"]
  E["独立引擎进程 utilityProcess<br/>任务 / 检索 / 四维核验 / 提案 / 评测 / RSI"]
  DB[("SQLite (node:sqlite 3.54.1)<br/>版本化事实 / 触发器 / FTS5 / Trace")]
  C["claude CLI（无头、禁用工具）"]
  G["agy CLI（无头、禁用工具）"]
  A["DeepSeek / Gemini API（可选）"]

  UI -- "类型化 IPC（Zod 双向校验）" --> M
  M -- "IPC / 按次下发 Key" --> E
  E --> DB
  E -- "正式创作默认全 claude" --> C
  E -. "手动切换 / Judge" .-> G
  E -. "测试与低成本写作（flash 等）" .-> A
```

### 2.1 核心技术选型

| 层次 | 选型 | 理由 |
|---|---|---|
| 桌面壳 | Electron 45.5.0（内置 Node 24.22.3） | TypeScript 统一全栈；不依赖本机 Rust/Xcode；不监听任何 HTTP 端口 |
| 进程模型 | 主进程 + 独立 `utilityProcess` 引擎 + 沙箱渲染进程 | 引擎与界面解耦，引擎崩溃自动重启；API Key 留在主进程钥匙串，引擎仅在发请求时单次取用，渲染进程永不可读 |
| 数据存储 | Electron 内置 `node:sqlite`（SQLite 3.54.1） | 零原生编译；原生支持事务、触发器、FTS5 全文检索；`synchronous=FULL` + 每次提交前自动备份 |
| 契约校验 | TypeScript 7.0.2 + Zod 4.6.7 | IPC 双向参数、模型 JSON 输出、数据库 JSON 字段共用一套 schema |
| 界面 | React 19.3.1 + Tailwind 4.3.5 + Vite 8.4.1 / electron-vite 6.0.0 | Liquid Glass 视觉体系，事件驱动刷新（`window.arc.onChange`） |
| 测试 | Vitest 5.1.2 + Playwright 1.65.2 | 系统 Node 26.14.0 与 Electron Node 24.22.3 双运行时回归 + 真实 `.app` 端到端强杀与试写 |

---

## 3. 九项 CRM 技术要点在 arc-next 的落地

| # | 要点 | arc-next 实现 | 实测验证 |
|---|---|---|---|
| 1 | **可信事实真源** | `entities` + `entity_versions` 追加式版本库；SQLite 触发器拒绝无已确认提案的写入；模型步骤只拿只读连接 | R0/R1 16 项数据库守卫测试 + 每次启动引擎自检 |
| 2 | **记忆分离与确认** | 三类记忆物理分表：故事事实（按书）、作者偏好（跨书）、参考资料（只读）；同词在 3 章被作者删掉才提候选，确认后才进提示词，冲突时新版取代旧版 | `store.test.ts` 覆盖偏好候选、驳回不再提、版本取代链 |
| 3 | **引用版本失效** | 每份上下文记录 `来源 + 版本 + SHA-256`；确认前复查过期依据；设定改动后列出受影响旧章（只提醒不自动改）；别名精确匹配 + FTS5 双字切分 + 最近章节倒数排名融合；未点名角色自动压缩 | R4 资料上限调至 20,000 + 压缩，未放入从 40 项降至 **2 项** |
| 4 | **工具分级** | `read / reversible / external / critical` 四级；套餐 CLI 以禁用工具模式运行，模型只能返回文本或 JSON，无权直接落盘或调外部动作 | `store.test.ts` 验证 step 调用方被 `FORBIDDEN` 拦截全部 26 个高危/外部方法 |
| 5 | **HITL 提案状态机** | `awaiting_author → confirmed → committed → reverted`（另含 `rejected / stale`）；确认绑定 64 位 `contentHash`；确认与落盘在**同一 SQLite 事务**；撤销为追加反向提交；手改正文后撤销报 `HUMAN_EDITED` | R1 81 强杀点 × 2 运行时 + 200 轮随机强杀，0 损坏、0 已回复提交丢失 |
| 6 | **长任务可恢复** | `localize → plan → context → draft → extract → verify ⇄ revise → propose` 每步输入哈希与产出入库；重启自动复算；结果不明标 `outcomeUnknown` 且**不自动重发** | R2 103 强杀点 × 2 运行时全部续跑一致；20 次结果不明均拒绝自动重发 |
| 7 | **四维并行核验** | 确定性规则先行（毫秒级，可阻断）；人设/伏笔/时间线/文风四路并行只读语义核验，必须附正文逐字引文（找不到直接作废）；核验失败标「未核验」不冒充通过；两路矛盾标 `REVIEW_CONFLICT` | R0 Claude 四路并发 20/20 无限流（中位 7.1s vs 顺序 20.7s）；R3 3 章 12 次核验全部完成 |
| 8 | **双层评测与 RSI** | 40 例四组（回归 16 / 待修 4 / 安全 12 / 留出 8；17 规则 + 23 模型）；安全集要求连续 3 轮全过；Judge 0/1/2 分制 + 问题清单（`must/better`）；RSI 只改提示词补充/方法文件，锁定规则与题目 | R4 安全集 36/36；留出集 8/8；真实 RSI 1 轮补丁因退化被程序拒绝；Judge 第 1 轮校准 7/10 |
| 9 | **Trace 与预算熔断** | 本地 SQLite 记录每次调用（后端、模型、档位、token/缓存/思考、金额、耗时、`skillHash`、`contextHash` 前 8 位、调教版本），不落盘提示词原文，错误脱敏；调用前按最坏情况预占，套餐 token 与 API 金额双轨分开记账 | R2 真实后端超当天上限拦截 1 次（未发出）；R4 单章 ¥0.286 三账一致 |

---

## 4. 模块与源码目录速查

```text
arc-next/
  src/main/           Electron 主进程、窗口、单实例锁、macOS 钥匙串 Key 管理
  src/preload/        contextBridge（window.arc.request / onChange）
  src/shared/         domain.ts（实体/后端/定价/设置）、ipc.ts（全量 Zod 契约与错误码）
  src/engine/
    db/               建表、触发器、迁移、提交前自动备份
    store.ts          事务型事实库、提案状态机、追加式撤销、偏好管理
    consistency.ts    启动与提交后全库一致性校验（从已确认提案重算比对）
    context/          FTS5 双字切分检索、倒数排名融合、角色压缩、引用版本与缺口
    jobs/             长任务状态机、断点续跑、outcomeUnknown 保护、四级预算/金额熔断
    steps/            建书（frame/cast）、译英、规划、写正文、抽取（背景/近况分离）、修订
    verify/           确定性规则引擎 + 四路并行只读语义核验 + 引文核对与冲突检测
    models/           claude-cli、agy-cli、DeepSeek/Gemini API、scripted 适配器与双轨账本
    skills/           21 个 InkOS Skill 加载、按步骤分配、SHA-256 完整性校验
    eval/             40 例评测、Judge 校准、抽取复测 replay、受限 RSI 提议与门禁
  src/ui/             React 19 界面（8 个面板，agy 实现）
  assets/inkos-skills/ 原样保留的 21 个 InkOS Skill + LICENSE + 哈希清单
  scripts/            package.mjs（.app 打包与 ad-hoc 签名）、dmg.mjs（.dmg 打包）、app-smoke.ts、quota.ts
  trials/             R0/R2/R3/R4/R5 实测与耐久测试脚本
  tests/ & tests-ui/  12 个测试文件、202 项自动化测试
```

---

## 5. R0–R5 全周期实测数据汇总

### 5.1 工程与稳定性实测
- **双运行时回归测试**：系统 Node 26.14.0 与 Electron Node 24.22.3 均通过 **12 文件 / 202 项**，`tsc --noEmit` 与 `electron-vite build` 通过。
- **安装包验收**：`Arc Next.app` 264 MB，`Arc-Next-0.0.1-arm64.dmg` 135 MB（arm64，ad-hoc 签名，`codesign --verify --deep --strict` 通过）；从挂载的 dmg 启动后冷启动约 0.4–0.5s、**0 个 TCP 监听端口**、退出后残留进程 **0**。
- **崩溃一致性**：R1 81 强杀点 × 2 运行时 + 200 轮随机强杀，R2 103 强杀点 × 2 运行时，**0 数据损坏、0 已回复提交丢失**。

### 5.2 真实模型写作实测
- **R0 CLI 稳定性**：`claude`（`claude-opus-5-5`，medium）结构化输出 **53/53** 一次合格、四路并发 **20/20** 无限流、修复重试 **3/3**；`agy`（`gemini-4-neon-medium`）**7/7**（单次固定约 10,100 输入 token）。
- **R3 盲评（《死当》，全阶段 `claude`，英文设定直出中文）**：建书 36,579 token；第 1–3 章分别 114,631 / 120,803 / 127,042 token（均未触发修订，低于 15 万止损线）；与旧版同设定 3 章（合计 132,917 token）双盲对比，**新版 2:1 胜出**（第 1、3 章新版，第 2 章旧版）。
- **R4 抽取修复与资料压缩（`deepseek-flash / low`）**：单章冒烟 ¥0.286（107,506 token，2,001 字，含 1 次修订），任务金额/逐次调用/账本增量三者一致；《死当》第 1、3 章抽取复测 9 次人物更新背景 **100% 保留**；资料上限调至 20,000 + 压缩后，未放入项从 40 项降至 **2 项**。
- **R5 连续 10 章耐久测试（《死当》副本，全阶段 `deepseek-flash / low`）**：**待实测**（测试脚本 `arc-next/trials/r5-endurance.ts` 已就绪并在副本启动，但在第 4 章首次取用 DeepSeek Key 时阻塞于 macOS `SecurityAgent` 钥匙串授权弹窗超过 30 分钟，已安全终止并记录于 `R5_CHECKPOINT.md`；授权后一条命令即可跑完并回填实测表）。

### 5.3 评测、RSI 与 Judge 校准实测
- **评测集**：40 例（回归 16、待修 4、安全 12、留出 8；17 规则 + 23 模型），安全集连续 3 轮 **36/36** 全过，留出集 **8/8 → 8/8**。
- **真实 RSI**：R4 跑完 1 轮，模型补丁修好了称呼题，但导致“回收伏笔”退化 1 次，**程序门禁自动拒绝**；查明称呼题根因在代码后直接修代码，该题从 3 轮全错变为 3 轮全对。
- **Judge 校准（第 1 轮）**：10 个样本人工打分（`2, 2, 2, 1, 1, 2, 2, 2, 2, 2`），`deepseek-flash / low` 同款提示词直评一致 **7/10**，0/2 对立 0 次。**局限如实说明**：漏掉了全部两个 1 分样本（模型偏向打 2 分）、样本集中尚无 0 分样本，区分力尚未充分验证，因此未达到盲信标准。

---

## 6. 当前已知限制（如实）

1. **只打包 macOS arm64，ad-hoc 签名**：无 Apple Developer ID 签名与公证，跨机器拷贝后首次打开需通过 Finder 右键打开或系统设置放行；每次重新打包换签名后，macOS 可能再次询问钥匙串访问权限。
2. **套餐模式成本偏高**：全阶段 `claude` 约 11.5–12.7 万 token/章（无修订），若触发修订可能逼近 15 万止损线；生产中可将译英、抽取、核验切至 `deepseek-flash` 降本（估算省 48%–64% 套餐 token），但正式创作默认分工保持全 `claude` 由作者自行按需调整。
3. **长书上下文仍会随章数增长**：20,000 token 上限与未点名角色压缩推后了满载时机，但超长篇（数十章以上）仍需历史归档或按卷折叠策略。
4. **Judge 区分力未完全验证**：第一轮 7/10 缺少 0 分样本且漏了两个 1 分样本，需补充低分样本继续校准。
5. **物理断电未实测**：强杀测试用的是进程级 SIGKILL（配合 `synchronous=FULL` 与 `fullfsync`），未做硬件拔电源测试；数据库触发器防程序缺陷与模型越权，不防直接手动篡改 `.db` 文件。

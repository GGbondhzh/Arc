# AGENTS.md — Arc / Arc Next 唯一入口与自包含指南

> **面向对象**：任何零上下文进入 `~/Arc` 的编码、规划或评审 Agent（如 Claude / agy）。
> **自包含承诺**：只读本仓库内文档即可完整掌握项目定位、R0–R5 实测成果、后续规划与待拍板项、规则边界以及与 AI Native CRM 九项要点的精确对照。
> **更新日期**：2026-12-18。当前分支：`arc/core`。

---

## 0. 阅读顺序（先读什么，后读什么）

1. **先读本文件（`~/Arc/AGENTS.md`）**：掌握一句话定位、铁律、贡献边界、当前状态一页纸、下一步清单、硬规则与文档地图。
2. **再读规划与待拍板（[`docs/arc/ROADMAP.md`](docs/arc/ROADMAP.md)）**：了解新协作分工、待用户拍板的 7 项决策（D1–D7）、市场雷达 M0/M1/M2 与作者作品抽象路线、以及 5 项已知工程待办。
3. **按需读历史实测与阶段明细（[`docs/arc/PROGRESS.md`](docs/arc/PROGRESS.md) & [`docs/arc/R5_REPORT.md`](docs/arc/R5_REPORT.md)）**：核查 R0–R5 逐阶段实测数据、10 章耐久测试逐章表、成本账本与异常记录。
4. **若要核对项目目的 / 简历口径 / CRM 对比（[`docs/arc/crm/01_项目目的说明.md`](docs/arc/crm/01_项目目的说明.md) → [`docs/arc/crm/02_CRM技术要点与Arc映射表.md`](docs/arc/crm/02_CRM技术要点与Arc映射表.md) → [`docs/arc/crm/03_CRM原始材料索引.md`](docs/arc/crm/03_CRM原始材料索引.md)）**：仓库内已存正本，与桌面 `~/Desktop/Arc项目目的与CRM/` 一一对应。
5. **按具体任务下钻**：
   - 接手 `arc-next/` 开发：读 [`arc-next/AGENTS.md`](arc-next/AGENTS.md)、[`arc-next/docs/UI_CONTRACT.md`](arc-next/docs/UI_CONTRACT.md)、[`arc-next/docs/SIGNING.md`](arc-next/docs/SIGNING.md)；
   - 讨论/开发市场雷达：读全文 [`docs/arc/Arc市场雷达方案.md`](docs/arc/Arc市场雷达方案.md)；
   - 准备演示或面试 QA：读新版四件套（`docs/arc/*_新版.md`）。

---

## 1. 项目一句话定位

**Arc Next**（`~/Arc/arc-next/`）是以 **AI Native CRM 九项 Agent 治理要点**为骨架、为长篇小说创作全新重写的本机单用户写作 Agent（macOS 桌面应用：Electron + 独立引擎进程 `utilityProcess` + `node:sqlite` + 套餐 CLI / API 双轨模型）。

---

## 2. 铁律

**真相文件拥有事实 · Agent 拥有推理 · 作者拥有最终决策。**

在 `arc-next/` 中由架构与数据库强制落地（来源：[`docs/arc/R1_REPORT.md`](docs/arc/R1_REPORT.md)、[`docs/arc/crm/02_CRM技术要点与Arc映射表.md`](docs/arc/crm/02_CRM技术要点与Arc映射表.md)，2026-12-16–17）：
- **只读隔离**：模型步骤只拿只读数据库连接；套餐 CLI（`claude` / `agy`）以禁用工具模式运行，模型无写库与外发工具权限；
- **数据库守卫**：SQLite 触发器拒绝任何无已确认提案的事实/章节写入，阻止 `INSERT OR REPLACE` 覆盖历史；
- **原子确认与可逆撤销**：确认绑定 64 位 `contentHash`，确认与落盘在同一 SQLite 事务内完成；撤销为追加反向提交；人工手改章节受 `HUMAN_EDITED` 保护，绝不被撤销静默覆盖。

---

## 3. 贡献边界与许可证（AGPL-3.0-only）

| 层次 | 位置 | 归属、实测规模与硬规则 |
|---|---|---|
| **InkOS 上游** | `master@9a46f831`（作者 Narcooo）；21 个内置 Skill 原文位于 `arc-next/assets/inkos-skills/`（41 个 Markdown + `LICENSE`，约 89 KB） | 上游开源资产，**原样保留并附启动时 SHA-256 校验，严禁修改任何原文**。不引用上游代码。仓库整体沿用 **GNU AGPL-3.0-only**，保留上游署名与 `LICENSE`。 |
| **Arc 旧魔改版** | `packages/core/src/arc/`、`packages/studio/`、`apps/desktop/`、`Arc.app` | 阶段 A–Q 在 InkOS 仓库内以 JSON + Hono HTTP 实现的初版，仅作对照与回滚；**R0 起已冻结，不再改动业务代码**（仅维护过打包 Helper 后台属性 `e46a094f`）。 |
| **arc-next 重写版** | `arc-next/`（主开发目录）、`Arc Next.app` | 独立项目，**零引用旧 `packages/*`**。2026-12-18 实测规模：源码 **12,298 行** + 测试 **2,434 行** = **14,732 行** TS/TSX（12 个测试文件）。全自研：SQLite 版本化事实库与触发器、HITL 同事务确认与撤销、可恢复长任务与双轨预算熔断、四维并行核验、40 例评测与受限 RSI、Judge 校准、Trace、8 页 Liquid Glass UI、macOS 签名打包。 |
| **AI Native CRM 方法论参考** | 映射正本在 `docs/arc/crm/`；原始教学文档在 `~/Desktop/AI Agent 学习/原始文档/`；只读源码在 `~/Downloads/AiNativeCrm-main/` | 降级为方法论对照参考，不作为主项目；对外表述须诚实区分 CRM 教学文档说法、CRM 源码实测与 Arc 单机重写取舍。 |

---

## 4. 当前状态一页纸（截至 2026-12-18）

- **总体阶段**：**R0–R5 核心重写与 macOS 打包加固已全部收官**，进入「待用户拍板下一能力（市场雷达 M0 / 工程待办）」阶段。
- **核心实测数字（全部为本机实测，非估算）**：
  - **自动化回归**：`npm run typecheck`、`npm run build`、系统 Node 26.14.0（**202/202**）、Electron Node 24.22.3（**202/202**）全过（来源：[`R5_REPORT.md`](docs/arc/R5_REPORT.md)，2026-12-17）。
  - **强杀与断点续跑**：R1 81 强杀点 × 2 运行时 + 200 轮随机强杀 0 损坏、0 已回复提交丢失（[`R1_REPORT.md`](docs/arc/R1_REPORT.md)，2026-12-16）；R2 103 强杀点 × 2 运行时全部续跑一致，20 次 `outcomeUnknown` 均拒绝自动重发（[`R2_REPORT.md`](docs/arc/R2_REPORT.md)，2026-12-16）。
  - **质量盲评**：R3 同设定《死当》3 章盲评，**新版 2:1 胜出**（第 1、3 章新版，第 2 章旧版；[`R3_REPORT.md`](docs/arc/R3_REPORT.md)，2026-12-16）。
  - **评测与受限 RSI**：40 例四组评测中安全集 **36/36**、留出集 **8/8**；1 轮真实 RSI 补丁因回归退化被程序门禁拒绝，称呼根因改入代码（[`R4_REPORT.md`](docs/arc/R4_REPORT.md)，2026-12-16）；Judge 第 1 轮 10 样本一致率 **7/10**（漏掉 2 个 1 分且缺 0 分样本，目前标「仅供参考」，2026-12-17）。
  - **10 章耐久测试（R5）**：《死当》副本全阶段 `deepseek-flash / low` 连续写第 4–13 章（**24,347 字**，均 2,435 字/章），成稿 **¥3.8082**（均 ¥0.3808/章），含 4 次断连/重启重试总增量 ¥4.2967，三账一致误差 `< 1e-6`，套餐账本 `1,282,918 / 2,000,000` 零变动，`r4→r14`，实体 191，0 硬冲突，四路核验 37/40 完成 + 3 路瞬断诚实标 `unverified`，重启 + 撤销（`r14→r15`）+ 重确认（`r15→r16`）逐字一致（[`R5_REPORT.md`](docs/arc/R5_REPORT.md)，2026-12-17）。
  - **打包与签名加固**：`Arc-Next-0.0.1-arm64.dmg`（135 MB）与 `Arc Next.app`（264 MB），启动 0 TCP 监听端口、退出 0 残留进程；已切至稳定本地证书 **`Arc Next Local Signing`**（commit `8509bb3e`）根治钥匙串弹窗，新旧两版 Electron Helper 均已写 `LSBackgroundOnly=true`（`77577c23`、`e46a094f`，2026-12-17）。
- **工作区注意项（2026-12-18 `git status` 实测）**：工作区存在 2 处既有未提交代码修改（`arc-next/src/engine/eval/runner.ts`、`arc-next/tests/eval.test.ts`，+2/-1 行）及未跟踪目录 `docs/arc/en-exp/`，待用户确认归属（D6），提交其他任务时严禁混入。

---

## 5. 下一步清单（详情与依据见 [`docs/arc/ROADMAP.md`](docs/arc/ROADMAP.md)）

1. **待用户拍板（D1–D7）**：市场雷达 5 个关键决策（数据源档位推荐 L0+L1、是否允许单页 HTTP 抓取、定位卡进上下文方式、默认分析模型、晋江是否进 M1）+ 工作区未提交改动归属 + 正式默认分阶段模型评估。
2. **新能力候选**：
   - **市场雷达 M0 → M1 → M2**（方案待批，全文见 [`docs/arc/Arc市场雷达方案.md`](docs/arc/Arc市场雷达方案.md)）；
   - **作者作品抽象（笔风卡 / 结构卡 / 世界观卡）**（未开始，待 M0 定案后出设计方案）；
   - **明确暂不立项**：云端多租户、通用 OpenAI 兼容端点。
3. **已知 5 项工程待办（R3–R5 实测暴露）**：
   - Judge 校准补齐 0/1 分样本至 ≥20 例并复测一致率与 Kappa；
   - `deepseek-flash` 译英/核验专项对比实测（供拍板是否调整默认分工）；
   - 超长篇上下文按卷折叠/历史归档（R5 第 13 章未放入项达 102 项）；
   - 排查规划步骤多跑一轮（R3 第 2、3 章约多耗 1.6 万 token/章）；
   - 核查工作区未提交改动与 `docs/arc/en-exp/`。
4. **协作分工规则（2026-12-17 起）**：用户直接控制所有开发 Agent 并拍板；Muse 负责市场方向与技术讨论、**不再直接派发开发任务**；agy / Claude 仅按用户直接指令开发或写文档。

---

## 6. 硬规则（开发 / 测试 / 打包 / 密钥 / 额度）

### 6.1 开发与模型规则
1. **小步提交，绝不 `git push`**：按逻辑拆小 commit，提交前只 `git add` 本次任务涉及的文件，不混入工作区无关改动；除非用户明确要求，禁止 `push`。
2. **测试一律 `deepseek-flash / low`**：联调、评测、耐久测试一律使用 `deepseek-flash / low`（不消耗套餐额度）；正式创作默认分工保持全 `claude`，**未经用户批准不得修改默认分阶段模型**。
3. **双 Node 全量回归**：代码变更阶段必须通过 `npm run typecheck`、`npm run build`，并在**系统 Node（26.14.0）与 Electron 内置 Node（24.22.3）**两个运行时分别跑通全量测试（当前基线：14 文件 / 218 项，含 `tests/architecture.test.ts` 与 `tests/engine-app.test.ts`）。
4. **数字口径与诚实**：文档每个关键结论须标明来源与日期；数字只写本机实测，估算必须显式标「【估算】」并附依据；未验证或存在局限的能力如实注明。
5. **只改需求范围**：需求明确「只写文档 / 只出方案 / 不改代码」时，零改动业务代码。

### 6.2 打包与桌面同步规则（macOS arm64）
1. **稳定本地签名证书**：`arc-next/scripts/package.mjs` 优先使用登录钥匙串中的 **`Arc Next Local Signing`** 证书签名（见 [`arc-next/docs/SIGNING.md`](arc-next/docs/SIGNING.md)），确保 `Designated Requirement` 稳定、避免钥匙串重复弹窗；仅在本机无证书时回退 ad-hoc。
2. **Helper 后台属性**：所有 Electron Helper 子应用必须写入 `LSBackgroundOnly=true`（已固化于 `arc-next/scripts/package.mjs` 与 `apps/desktop/scripts/package.mjs`）。
3. **桌面产物边界**：桌面只保留两份 App——`~/Desktop/Arc Next.app`（重写版）与 `~/Desktop/AI Agent 学习/Arc.app`（旧版对照）。
4. **iCloud 桌面同步核实**：macOS iCloud 桌面同步可能把已删旧文件重新拉回；每次清理、替换或同步桌面文件后，**必须做实物核实**（确认路径、大小与时间戳）。

### 6.3 密钥与安全规则
- **绝不读取、打印、回显或写入任何 API Key / Token**（包括代码、日志、数据库、备份、Trace 与对话输出）。
- API Key 由主进程通过 Electron `safeStorage` 经 macOS 钥匙串（`Arc Next Safe Storage`）加密存储；引擎仅在发请求时单次取用，渲染进程永不可读；错误日志必须脱敏。

### 6.4 额度汇报规则
每次阶段完成、检查点或任务汇报结尾，必须附当前 agent 的两档套餐额度剩余与恢复时间；**查不到直接明说查不到，禁止估算**。
- Claude 查法（不耗 token）：`claude -p "/usage" --output-format json --no-session-persistence`（输出为已用，剩余 = `100% − 已用`）。
- agy 查法：`agy usage`（若受环境或命令限制查不到，如实说明）。

---

## 7. 文档地图与正本/副本关系

> **单一真相源原则（2026-12-18 确立）**：所有核心规划、进度、方案与 CRM 映射文档均以 **`~/Arc/` 仓库内为正本**；桌面文件夹内同名文档为同步副本，并在文件头注明正本路径，避免双份漂移。

### 7.1 仓库目录速览
```text
~/Arc/
  AGENTS.md                     【唯一入口】本文件
  arc-next/                     【主开发目录】重写版独立项目（零引用 packages/*）
    AGENTS.md                   代码地图：分层、请求链路、目录速查、扩展步骤、命令与硬约束
    src/{main,preload,shared,engine,ui}/
    assets/inkos-skills/        21 个上游 Skill 原文 + SHA-256 清单（只读禁改）
    scripts/                    package.mjs / dmg.mjs / app-smoke.ts / quota.ts
    tests/ & trials/            14 测试文件（含架构约束与引擎核心测试）& R0–R5 实测/耐久脚本
    docs/                       UI_CONTRACT.md / UI_REQUESTS.md / SIGNING.md
  docs/arc/                     【文档正本中心】规划、进度、报告、方案、新版四件套、CRM 对照
    ROADMAP.md                  后续规划、协作规则、待拍板项（D1–D7）、工程待办
    PROGRESS.md                 阶段 A–Q 与 R0–R5 完整检查点与实测总览
    Arc市场雷达方案.md          市场雷达完整设计方案（含五平台实测与 §10 待拍板）
    R0_REPORT.md – R5_REPORT.md R0–R5 逐阶段实测报告
    Arc*_新版.md                新版四件套（项目解析 / 架构与面试QA / 评测与RSI QA / 演示脚本）
    crm/                        项目目的、CRM 九要点映射、CRM 原始材料索引（正本）
  packages/ & apps/desktop/     旧魔改版与上游 InkOS（冻结对照，不改动）
```

### 7.2 仓库正本 ↔ 桌面副本映射表

| 文档主题 | 仓库正本（以此为准） | 桌面同步副本（文件头已标正本） |
|---|---|---|
| 后续规划与待拍板 | `~/Arc/docs/arc/ROADMAP.md` | `~/Desktop/AI Agent 学习/Arc后续规划.md` |
| 阶段进度与实测记录 | `~/Arc/docs/arc/PROGRESS.md` | `~/Desktop/AI Agent 学习/Arc进度.md` |
| 市场雷达完整方案 | `~/Arc/docs/arc/Arc市场雷达方案.md` | `~/Desktop/AI Agent 学习/Arc市场雷达方案.md` |
| 项目目的与简历定位 | `~/Arc/docs/arc/crm/01_项目目的说明.md` | `~/Desktop/Arc项目目的与CRM/01_项目目的说明.md` |
| CRM 九技术点映射表 | `~/Arc/docs/arc/crm/02_CRM技术要点与Arc映射表.md` | `~/Desktop/Arc项目目的与CRM/02_CRM技术要点与Arc映射表.md` |
| CRM 原始材料索引 | `~/Arc/docs/arc/crm/03_CRM原始材料索引.md` | `~/Desktop/Arc项目目的与CRM/03_CRM原始材料索引.md` |
| 新版四件套与 R0–R5 报告 | `~/Arc/docs/arc/Arc*_新版.md`、`R0_REPORT.md`–`R5_REPORT.md` | `~/Desktop/AI Agent 学习/` 同名副本 |

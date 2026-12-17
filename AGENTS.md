# AGENTS.md — Arc / Arc Next 项目常驻指南

> 面向进入本仓库的编码与规划 Agent。短而常驻，开工前必读。更新日期：2026-12-17。

## 1. 一句话定位

**Arc Next**（`arc-next/`）是以 AI Native CRM 九项治理要点为骨架、为长篇小说创作重写的本机单用户写作 Agent（macOS 桌面应用：Electron + 独立引擎进程 `utilityProcess` + `node:sqlite` + CLI/API 双轨模型）。

## 2. 铁律

**真相文件拥有事实 · Agent 拥有推理 · 作者拥有最终决策。**

在 `arc-next/` 中由架构与数据库强制落地：
- 模型步骤只拿只读连接，无写库与外发工具权限；
- SQLite 触发器拒绝任何无已确认提案的事实写入；
- 确认与落盘在同一 SQLite 事务内完成，撤销为追加反向提交，人工手改章节被 `HUMAN_EDITED` 保护。

## 3. 贡献边界与许可证（AGPL-3.0-only）

| 层次 | 位置 | 归属与规则 |
|---|---|---|
| **InkOS 上游** | `master@9a46f831`（作者 Narcooo）；21 个内置 Skill 原文在 `arc-next/assets/inkos-skills/`（41 个 Markdown + `LICENSE`，约 89 KB） | 上游开源资产，**原样保留并附 SHA-256 校验，禁止修改原文**。长篇写作方法思路借鉴后全新实现，不引用上游代码。仓库整体沿用 **GNU AGPL-3.0-only**，保留上游署名与 `LICENSE`。 |
| **Arc 旧魔改版** | `packages/core/src/arc/`、`packages/studio/`、`apps/desktop/`、`Arc.app` | 阶段 A–Q 在 InkOS 仓库内以 JSON + Hono HTTP 实现的初版，仅作对照与回滚；**R0–R5 起冻结，不再改动**。 |
| **arc-next 重写版** | `arc-next/`（主开发目录）、`Arc Next.app` | 独立项目，**不引用旧 `packages/*`**。全自研：SQLite 版本化事实库与触发器、HITL 同事务确认与撤销、可恢复长任务与双轨预算熔断、四维并行核验、40 例评测与受限 RSI、Judge 校准、Trace、Liquid Glass UI、macOS 打包。 |

## 4. 目录地图

```text
~/Arc/
  AGENTS.md                 本文件（根指南）
  packages/                 上游 InkOS 与旧魔改版 core / studio / cli（冻结对照）
  apps/desktop/             旧魔改版 Electron 壳（Arc.app）
  docs/arc/                 项目进度、架构映射、R0–R5 报告、市场雷达方案、新旧版文档
  arc-next/                 【主开发目录】重写版独立项目
    AGENTS.md               指向根指南与常用命令速查
    src/main/               Electron 主进程、窗口、单实例锁、钥匙串 Key 隔离
    src/preload/            contextBridge（window.arc.request / onChange）
    src/shared/             领域模型与全量 Zod IPC 契约
    src/engine/             db / domain / context / jobs / steps / verify / models / skills / eval
    src/ui/                 React 19 + Tailwind 4 界面（8 个面板）
    assets/inkos-skills/    21 个上游 Skill 原文 + 哈希清单（只读禁改）
    scripts/                package.mjs / dmg.mjs / app-smoke.ts / quota.ts
    tests/ & trials/        12 文件 202 项自动化测试 & R0–R5 实测/耐久脚本
    docs/                   UI_CONTRACT.md / UI_REQUESTS.md / SIGNING.md
```

## 5. 开发规则

1. **小步提交，绝不 `git push`**：按逻辑拆小 commit，提交前只 `git add` 本次任务涉及的文件，不把工作区无关改动混入提交；除非用户明确要求，禁止 `push`。
2. **模型档位纪律**：联调、评测、耐久测试一律使用 `deepseek-flash / low` 低档（不消耗套餐额度）；正式创作默认分工保持全 `claude`，**未经用户批准不得修改默认分阶段模型**。
3. **每阶段跑双 Node 测试**：代码变更阶段必须通过 `npm run typecheck`、`npm run build`，并在**系统 Node（26.14.0）与 Electron 内置 Node（24.22.3）**两个运行时分别跑通全量测试（当前基线：12 文件 / 202 项）。
4. **文档数字只写实测**：只写本机亲手测得的数字；估算或推算必须显式标「估算」并附依据；未实现、未验证或存在局限的能力如实注明，严禁把计划写成已完成。
5. **只改需求范围**：需求明确「只写文档」或「只出方案」时，零改动业务代码。

## 6. 打包规则（macOS arm64）

1. **稳定本地签名证书**：`arc-next/scripts/package.mjs` 优先使用登录钥匙串中的 **`Arc Next Local Signing`** 证书签名（详情见 `arc-next/docs/SIGNING.md`），确保 `Designated Requirement` 稳定、避免重打包触发 macOS 钥匙串重复弹窗；仅在本机无此证书时回退 ad-hoc。
2. **Helper 后台属性**：打包脚本必须为所有 Electron Helper 子应用写入 `LSBackgroundOnly=true`（已固化于 `arc-next/scripts/package.mjs` 与 `apps/desktop/scripts/package.mjs`），避免 Dock 出现多余 Helper 图标。
3. **桌面产物边界**：桌面只保留两份 App——`~/Desktop/Arc Next.app`（当前重写版）与 `~/Desktop/AI Agent 学习/Arc.app`（旧魔改版对照），不堆放多余副本。
4. **iCloud 桌面同步核实**：macOS iCloud 桌面同步可能会把已删除的 `.app` 或旧文档重新拉回；每次清理、替换或同步桌面文件后，**必须做实物核实**（确认路径、大小与时间戳）。

## 7. 密钥与安全规则

- **绝不读取、打印、回显或写入任何 API Key / Token**（包括代码、日志、数据库、备份、Trace 与对话输出）。
- API Key 由主进程通过 Electron `safeStorage` 经 macOS 钥匙串（`Arc Next Safe Storage`）加密存储；引擎仅在发请求时单次取用，渲染进程永不可读；错误日志必须脱敏。

## 8. 额度汇报规则

每次阶段完成、检查点或任务汇报结尾，必须附当前 agent 的套餐额度剩余与恢复时间；**查不到直接明说查不到，禁止估算**。
- Claude 查法（不耗 token）：`claude -p "/usage" --output-format json --no-session-persistence`（输出为已用，剩余 = `100% − 已用`）。
- agy 查法：`agy usage`（若受沙箱或网络限制查不到，如实说明）。

## 9. 文档索引

- **仓库内文档（`~/Arc/docs/arc/`）**：
  - 进度与规划：`PROGRESS.md`、`REWRITE_PLAN.md`、`Arc市场雷达方案.md`
  - 阶段报告：`R0_REPORT.md` – `R5_REPORT.md`、`PACKAGING.md`、`SMOKE_CLAUDE_CLI.md`
  - 新版四件套：`Arc项目解析_新版.md`、`Arc架构与面试深度QA指南_新版.md`、`Arc评测体系与RSI QA_新版.md`、`Arc演示脚本_新版.md`
  - 架构契约：`arc-next/docs/UI_CONTRACT.md`、`arc-next/docs/SIGNING.md`
- **桌面工作文档（`~/Desktop/AI Agent 学习/`）**：
  - `Arc进度.md`（主进度）、`Arc后续规划.md`（后续路线与分工）、`Arc市场雷达方案.md`、新版四件套与 R0–R5 报告副本、`Arc.app`（旧版对照）
- **项目目的与 CRM 隔离对照（`~/Desktop/Arc项目目的与CRM/`）**：
  - 项目目的说明、CRM 九项技术要点与 Arc 映射表（区分教学文档说法与源码实测）、CRM 原始材料索引

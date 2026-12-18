# CRM 原始材料索引（只写路径索引，不复制大文件）

> **文档归属**：仓库正本（`~/Arc/docs/arc/crm/03_CRM原始材料索引.md`）；桌面副本为 `~/Desktop/Arc项目目的与CRM/03_CRM原始材料索引.md`。修改以本文件为准。
> **整理日期**：2026-12-17（2026-12-18 纳入仓库正本）。用途：供零上下文读者与 Claude 隔离核对时按需定位原始教学文档与 CRM 源码，**严禁将大文件或整个源码仓库复制到本目录**。

---

## 1. 教学文档索引（`~/Desktop/AI Agent 学习/原始文档/`）

> 来源：2026-12-15 从飞书 Wiki 拉取到本地；基准对应 CRM 主分支提交 `679e09e8`（部分文档含 `XX` 待填实测占位符，引用时须标注“教学文档说法”）。

| 文件路径 | 大小（实测） | 修改日期 | 内容概要 |
|---|---|---|---|
| `~/Desktop/AI Agent 学习/原始文档/crm项目解析_FiSZd2Qu.md` | 28,554 B | 2026-12-15 | CRM 全栈架构（Next.js 16 + Supabase RLS + event_log）与 Pi Agent Core 工程规范（四级工具、HITL、三级记忆、网关、Mem0/WeKnora/Langfuse） |
| `~/Desktop/AI Agent 学习/原始文档/架构与面试深度_QA_指南_H0iXdlPM.md` | 51,862 B | 2026-12-15 | Q01–Q20 深度 QA（Q01–Q08 纯 Agent 主线；Q09–Q16 AI 全栈；Q17–Q20 介绍/预算/分布式/完成度边界） |
| `~/Desktop/AI Agent 学习/原始文档/CRM_评测体系与_RSI_链路：实现细节与面试_QA_OpXidlbK.md` | 26,392 B | 2026-12-15 | 双层评测（断言 + LLM Judge）、Judge 校准、线上抽检、RSI 五模块与可编辑面/锁定规则（含 `XX` 占位） |
| `~/Desktop/AI Agent 学习/原始文档/crm示例简历（简历要点个人按需压缩篇幅）_Sk8pd67d.md` | 14,090 B | 2026-12-15 | 纯 Agent 与 AI 全栈两版 CRM 示例简历（仅供参考结构，严禁照抄占位数字） |
| `~/Desktop/AI Agent 学习/原始文档/agent学习资源_OguSdB3g.md` | 32,867 B | 2026-12-15 | Agent 学习大纲与参考资料汇总 |
| `~/Desktop/AI Agent 学习/原始文档/两个开发_Skill：说明与使用_EsdedHza.md` | 1,447 B | 2026-12-15 | 开发辅助 Skill 总说明 |
| `~/Desktop/AI Agent 学习/原始文档/fullstack-desktop_Skill_说明_W5LYdBM4.md` | 1,498 B | 2026-12-15 | Fullstack Desktop Skill 说明 |
| `~/Desktop/AI Agent 学习/原始文档/pi-coding-agent_Skill_说明_Uyl4ddEc.md` | 1,581 B | 2026-12-15 | Pi Coding Agent Skill 说明 |

---

## 2. CRM 源码索引（`~/Downloads/AiNativeCrm-main/`）

> 来源：本地只读源码快照（包内文件修改时间多为 2026-11-16，落地本机时间 2026-12-16）。**只读对照，不在此目录运行第三方安装或改动代码。**

### 2.1 根文档与配置
- `~/Downloads/AiNativeCrm-main/package.json`（确认依赖 `@earendil-works/pi-agent-core@1.3.0`）
- `~/Downloads/AiNativeCrm-main/README.md`、`ARCHITECTURE.md`、`VISION.md`、`AGENTS.md`、`CLAUDE.md`

### 2.2 九项要点对应的核心源码路径（2026-12-17 实测核实存在）
| 主题 | 目录 / 文件路径（均在 `~/Downloads/AiNativeCrm-main/` 下） |
|---|---|
| Pi 运行时与模型网关 | `lib/agent-runtime/`（`model-gateway.ts`、`pi/`）、`lib/ai/gateway.ts`、`lib/agent-engine/edge/llm/run-model-call.ts` |
| 客户事实与记忆 | `lib/ai/customer-memory/`（`authority.ts`、`business-facts.ts`、`candidates.ts`、`consolidation.ts`、`policy.ts`、`extraction.ts`） |
| 外部集成（Mem0 / WeKnora / Langfuse） | `lib/ai/integrations/mem0.ts`、`lib/ai/integrations/weknora.ts`、`lib/ai/integrations/langfuse.ts` |
| RAG 版本与引用 | `lib/ai/rag/version.ts`、`lib/ai/citations/types.ts`、`lib/ai/agents/workbench-observed-evidence.ts` |
| MCP 契约与工具治理 | `lib/mcp/server.ts`、`lib/mcp/auth.ts`、`lib/mcp/audit.ts`、`lib/mcp/tools/governance.ts`、`lib/mcp/tools/`（30+ 工具） |
| 多专家协作与冲突治理 | `lib/ai/agents/collaboration-runtime.ts`、`lib/ai/agents/expert-conflict-governance.ts`、`lib/ai/agents/evidence-claims.ts` |
| 评测、Judge 与 Flywheel/进化 | `lib/ai/evals/evaluate-run.ts`、`lib/ai/evals/semantic-judge.ts`、`lib/ai/evals/contracts.ts`、`lib/agent-engine/flywheel/live.ts`、`lib/ai/apply-proposal.ts`、`lib/ai/evolution/aggregate.ts` |
| 预算门禁与事件队列 | `lib/ai/budget/check.ts`、`lib/ai/cost.ts`、`lib/event-log/register-handlers.ts`、`lib/agent-engine/queue/`、`workers/` |

---

## 3. Arc 侧关联对照文档索引

- [`../ARCHITECTURE_MAPPING.md`](../ARCHITECTURE_MAPPING.md)（阶段 A：CRM → InkOS 魔改版映射）
- [`../REWRITE_PLAN.md`](../REWRITE_PLAN.md)（重写计划 v2：CRM 九项要点作为 `arc-next` 骨架）
- [`../Arc项目解析_新版.md`](../Arc项目解析_新版.md)（R0–R5 收官后 `arc-next` 实测落地全貌）
- `~/Desktop/AI Agent 学习/写作Agent学习与开发顺序.md`（转向写作 Agent 的初始决策与 8 阶段路线）
- `~/Desktop/AI Agent 学习/CRM学习顺序.md`（早期 CRM 学习顺序记录）

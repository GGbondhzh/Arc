# Arc 架构映射：CRM 方法论 → InkOS 写作场景

> 状态：阶段 A 映射 + 阶段 B 核心闭环已落地（见文末“阶段 B 落地状态”）。日期：2026-12-16。分支：`arc/core`。
> 基线：上游 InkOS `master@9a46f831`（https://github.com/Narcooo/inkos，AGPL-3.0-only）。
>
> **署名与边界**：Arc 是 InkOS 的魔改分支，上游版权与 AGPL-3.0 许可证原样保留（见仓库根 `LICENSE`）。
> 本文把能力分成三类，不混写：
> - **【上游已有】**：InkOS 原有代码，路径可查，不属于 Arc 贡献。
> - **【缺口】**：对照 CRM 方法论还缺的部分。
> - **【Arc 待补】**：本次魔改计划补的最小落地。**写在这里不代表已实现**；完成后会改成带 commit 的条目。
>
> 铁律：**真相文件拥有事实、Agent 拥有推理、作者拥有最终决策。**

## 0. 盘点：InkOS 实际结构（上游）

| 层 | 位置 | 说明 |
|---|---|---|
| Monorepo | `package.json`、`pnpm-workspace.yaml` | pnpm workspace，3 个包，Node ≥22.16，pnpm ≥9 |
| core | `packages/core/src/`（约 323 个非测试 .ts） | Agent、管线、状态、harness、检索、LLM |
| cli | `packages/cli/src/index.ts` → `program.ts`，命令在 `commands/*.ts`，TUI 在 `tui/` | bin `inkos` |
| studio | `packages/studio/src/api/index.ts`（Hono 服务端）+ `src/main.tsx` / `App.tsx`（Vite + React） | Web 工作台 |
| 内置 Skill | `packages/core/skills/inkos-*/SKILL.md`（约 20 个），加载器 `packages/core/src/skills/` | 审稿、长篇、去 AI 味等 |
| 规格 | `spec/creative-harness-v2.md`、`docs/harness-result-first-redesign.md` | 上游设计文档 |
| 测试 | `packages/core/src/__tests__/`（146 项）、`*.flow.test.ts`，vitest | CI：`.github/workflows/ci.yml` |

CRM 对照源（只读）：`~/Downloads/AiNativeCrm-main`，关键位置 `lib/ai/customer-memory/`、`lib/ai/evals/`、`lib/ai/budget/check.ts`、`lib/ai/apply-proposal.ts`、`lib/ai/rag/version.ts`、`lib/mcp/tools/`、`lib/agent-runtime/model-gateway.ts`、`lib/agent-engine/guardrails/`。
教学文档（只读）：`~/Desktop/AI Agent 学习/原始文档/` 下的 crm项目解析、架构与面试深度 QA 指南（Q01–Q20）、CRM 评测体系与 RSI 链路。

---

## 1. 客户事实真源 → 故事真相文件

- **CRM 原型**：客户事实只来自可信源，Agent 不得凭推理写事实（QA 指南 Q01/Q05）。
- **【上游已有】**
  - 真相文件分级：`packages/core/src/interaction/truth-authority.ts`（`direction`/`foundation`/`rules`/`runtime-truth`/`memory` 五级；对应 `author_intent.md`、`current_focus.md`、`outline/story_frame.md`、`outline/volume_map.md`、`book_rules.md`、`current_state.md`、`pending_hooks.md`、`chapter_summaries.md`）。
  - 结构化运行态：`packages/core/src/models/runtime-state.ts`、`state/state-reducer.ts`、`state/runtime-state-store.ts`、`state/state-projections.ts`。
  - 落盘前真相校验：`pipeline/chapter-truth-validation.ts`、`agents/state-validator.ts`、`state/state-validator.ts`。
  - 书级锁：`state/manager.ts`（`acquireBookLock`）。
- **【缺口】** 没有一份“哪个文件归谁写”的显式写权限表（Agent 推理产物 vs 作者事实 vs 系统投影）；分级只用于分类，未在写入路径统一强制。
- **【Arc 待补·最小】** `packages/core/src/arc/truth-ownership.ts`：真相文件 → 所有者（author / system-projection / agent-proposal）映射 + `assertWritable(file, actor)`；配单测 `__tests__/arc-truth-ownership.test.ts`。先不改上游写路径，只提供守卫函数。

## 2. Mem0 → 作者偏好 / 文风记忆分离

- **CRM 原型**：三级记忆（事实 vs 偏好 vs 政策），客户记忆有候选→审核→固化（`lib/ai/customer-memory/candidates.ts`、`consolidation.ts`、`policy.ts`）。
- **【上游已有】**
  - 故事记忆检索：`utils/memory-retrieval.ts`（章节摘要 + 伏笔，SQLite FTS5 BM25，带 `retrievalTrace`）、`retrieval/local-search.ts`（`node:sqlite`）。
  - 文风：`agents/style-guide.ts`（`compileStyleGuide`，产出 `style_guide.md`），作者意图 `author_intent.md`。
- **【缺口】** 作者跨书偏好（口癖、禁用词、节奏偏好）与单书故事事实没有分开存储；没有“偏好候选 → 作者确认 → 固化”的流程，偏好不得反写真相文件这一约束不存在。
- **【Arc 待补·最小】** `packages/core/src/arc/author-memory.ts`：项目级 `arc/author_preferences.json`（与 `books/*/story/` 物理分离），条目状态 `candidate | confirmed | rejected`，只有 `confirmed` 进上下文；单测。

## 3. WeKnora 引用 → 世界观检索带版本失效

- **CRM 原型**：RAG 引用带来源版本，源文档变更后旧引用失效（`lib/ai/rag/version.ts`、`lib/ai/citations/types.ts`，QA Q03）。
- **【上游已有】**
  - 素材检索：`materials/ingest.ts`、`materials/retrieve.ts`（返回 `source`、`markdownPath`、`charStart/charEnd`，有出处定位）。
  - 工件修订：`harness/artifact-revisions.ts`（`candidate/current/superseded`，`stageArtifactRevision` / `promoteArtifactRevision`），审计结果带 `reviewedContentHash`、`reviewedArtifact.revisionId`（`agents/continuity.ts`）。
- **【缺口】** 检索结果（`RetrievedMaterial`）不带源文件内容哈希/修订号；世界观设定被修改后，已引用它的章节/审计没有“引用已失效”标记。
- **【Arc 待补·最小】** `packages/core/src/arc/citation-version.ts`：给检索命中附加 `sourceChecksum`，提供 `isCitationStale(citation, currentChecksum)`；单测。暂不接入管线。

## 4. MCP 工具契约 → 工具分级：只读 / 提案 / 确认落盘

- **CRM 原型**：工具安全四级分类与可逆写（crm项目解析 2.3 要点一；`lib/mcp/tools/`）。
- **【上游已有】**
  - 风险分级：`harness/contracts.ts` `ActionRiskSchema = read | recoverable-write | destructive-write`。
  - 授权判定：`harness/runtime.ts` `isActionAuthorized`（read 放行；destructive 必须确认；`requiresConfirmation` 必须确认；可恢复写按 profile 的 `explicitRecoverableMutation/inferredMutation` 决定 execute/confirm）。
  - 能力注册：`harness/capability-registry.ts`（TypeBox 参数校验 + `ActionResultSchema` 输出校验）、`harness/production-capabilities.ts`、`harness/pi-tools.ts`、`agent/agent-tools.ts`。
  - 字段级权限：`harness/artifact-edit-policy.ts`、`harness/author-text-permission.ts`、`harness/structured-edit-permission.ts`。
- **【缺口】** 三级不等于 Arc 要的“只读 / 提案 / 确认落盘”：缺一个显式“提案（proposal）”层级——Agent 只能生成待作者确认的变更，而不是直接 recoverable-write。
- **【Arc 待补·最小】** `packages/core/src/arc/tool-tier.ts`：把上游 `ActionRisk` + `requiresConfirmation` 映射为 Arc 三级（`read` / `propose` / `commit`），纯函数 + 单测；后续再接入 `isActionAuthorized`。

## 5. HITL 提案状态机 → 章节提案 + 快照撤销 + 人工已改阻断

- **CRM 原型**：提案状态机 + 字段级一键撤销快照（`lib/ai/apply-proposal.ts`，QA Q13/Q14）。
- **【上游已有】**
  - 快照/回滚：`state/manager.ts` `snapshotState`（写入 `story/snapshots/<章号>`）、`restoreState`、`rollbackToChapter`；`state/chapter-delete.ts`。
  - 修订候选：`pipeline/chapter-revision-candidate.ts`、`harness/artifact-revisions.ts`。
  - 人工编辑标记：`interaction/edit-controller.ts` `recordManualEditObservation`（章节 `provenance: "edited"` + `manual-edit-review` 观察）。
- **【缺口】** 人工编辑只“记一条观察”，不阻断后续 Agent 覆盖该章；没有统一的提案状态机（proposed → accepted/rejected → applied → reverted）。
- **【Arc 待补·最小】** `packages/core/src/arc/proposal.ts`：提案状态机（纯 reducer，非法迁移抛错）+ `assertNotHumanEdited(chapterMeta)` 守卫（`provenance === "edited"` 时拒绝 Agent 覆盖，除非作者显式确认）；单测。

## 6. 长任务状态机：大纲→草稿→审计→修订→确认→落盘→状态更新，可恢复

- **CRM 原型**：长任务状态机 + 受控断点续跑（QA Q04/Q11/Q19）。
- **【上游已有】**
  - 管线：`pipeline/runner.ts`（`writeNextChapter` / `writeChapters` / `reviseDraft` / `_executeNextChapterLocked`：准备输入 → 写草稿 → 审查观察 → 构建落盘输出 → 真相校验 → `persistChapterArtifacts` → webhook）。
  - 恢复：`pipeline/chapter-state-recovery.ts`（settlement 重试）、`pipeline/chapter-projection-replay.ts`、`agent/interrupted-request.ts`、`harness/episode-store.ts`（`EpisodeStatusSchema = running|completed|failed|cancelled`）、`pipeline/persisted-governed-plan.ts`、失败保全 `preserveFailedWork`。
  - 审查分组断点进度：`agents/review-question-groups.ts`（`QuestionRecovery`）。
- **【缺口】** 阶段是代码顺序 + 日志（`logStage`），没有持久化的“章节阶段”字段；“作者确认”不是管线中的显式阶段（写完即落盘）。
- **【Arc 待补·最小】** `packages/core/src/arc/chapter-job.ts`：阶段枚举 `outline|draft|audit|revise|await_confirm|persist|state_update|done|failed` + 合法迁移表 + JSON 检查点读写（`resumeFrom`）；单测。先作为独立状态机，不改 `runner.ts`。

## 7. 并行核验：人设 / 伏笔 / 时间线 / 文风

- **CRM 原型**：多维度交叉事实核验（QA Q05）。
- **【上游已有】**
  - 连续性审计：`agents/continuity.ts`（`ContinuityAuditor`，带证据行号的 observations）、`pipeline/chapter-review.ts`、`agents/review-tool.ts`、审稿 Skill `packages/core/skills/inkos-story-review/SKILL.md`。
  - 伏笔：`pending_hooks.md` + `utils/hook-arbiter.ts`；状态校验 `agents/state-validator.ts`。
  - AIGC 检测（外部 API）：`agents/detector.ts`、`pipeline/detection-runner.ts`；去 AI 味 Skill `inkos-story-deslop`。
- **【缺口】** 审计是一个审稿 Agent 按问题分组顺序执行（`review-question-groups.ts` 中未见 `Promise.all`），没有按“人设/伏笔/时间线/文风”四个独立维度并行、各自出结论再汇总。
- **【Arc 待补·最小】** `packages/core/src/arc/parallel-verify.ts`：四维核验器接口 + `Promise.allSettled` 汇总（单维失败标 `unavailable` 不拖垮整体）；用假核验器写单测，不调用真实模型。

## 8. 双层评测 + RSI

- **CRM 原型**：断言层 + LLM Judge 双层、负分制、pass^k 稳定性门禁；RSI 自动补丁五模块（评测体系与 RSI 文档；`lib/ai/evals/`）。
- **【上游已有】** 单元/流程测试（vitest，`*.flow.test.ts`）；审计 observations；`scripts/audit-semantic-patterns.mjs`（语义模式审计脚本）；`interactive-film/evaluator.ts`（互动影游专用评估）。**未发现**针对章节质量的离线评测集、Judge 或 RSI 链路。
- **【缺口】** 整块缺失：评测集、确定性断言、Judge、pass^k、RSI。
- **【Arc 待补·最小】** `packages/core/src/arc/eval/`：`assertions.ts`（确定性断言：真相文件一致、禁用词、字数区间）+ `pass-k.ts`（k 次运行全过才算过）+ 小型 fixture；单测。Judge 与 RSI 本阶段不做，只留接口。

## 9. Trace / 成本预算熔断

- **CRM 原型**：Langfuse Trace + PII 脱敏；Token 预算熔断（`lib/ai/budget/check.ts`，QA Q06/Q18）。
- **【上游已有】**
  - 轨迹：`llm/agent-trajectory.ts`（conversation/run/modelCall/agentRole，AsyncLocalStorage）。
  - 用量证据：`llm/text-call-evidence.ts`（input/output/cacheRead token 归一化）；`scripts/summarize-model-calls.py`；`utils/logger.ts`、`utils/analytics.ts`。
  - 执行证据：`harness/execution-evidence.ts`、`harness/operation-receipts.ts`。
  - 密钥：`llm/secrets.ts`（`secrets.json`，不进仓库）。
- **【缺口】** 有 token 计数，**没有预算上限与熔断**（`maxTokens` 仅为单次输出上限）；没有按书/按任务的成本累计。
- **【Arc 待补·最小】** `packages/core/src/arc/budget.ts`：`BudgetGuard`（按 run 累计 token，超软阈值告警、超硬阈值抛 `ARC_BUDGET_EXCEEDED`）；单测。接入 provider 留到后续阶段。

---

## 汇总表

| # | 映射 | 上游已有（主要路径） | 缺口 | Arc 待补文件 |
|---|---|---|---|---|
| 1 | 事实真源 | `interaction/truth-authority.ts`, `state/*`, `pipeline/chapter-truth-validation.ts` | 无写权限表 | `arc/truth-ownership.ts` |
| 2 | 偏好记忆 | `utils/memory-retrieval.ts`, `agents/style-guide.ts` | 作者偏好未分离、无确认流 | `arc/author-memory.ts` |
| 3 | 引用版本 | `materials/retrieve.ts`, `harness/artifact-revisions.ts` | 检索无版本、无失效 | `arc/citation-version.ts` |
| 4 | 工具分级 | `harness/contracts.ts`, `harness/runtime.ts` | 无“提案”级 | `arc/tool-tier.ts` |
| 5 | HITL 提案 | `state/manager.ts` 快照/回滚, `interaction/edit-controller.ts` | 人工已改不阻断 | `arc/proposal.ts` |
| 6 | 长任务 | `pipeline/runner.ts`, `pipeline/chapter-state-recovery.ts`, `harness/episode-store.ts` | 无持久阶段、无确认阶段 | `arc/chapter-job.ts` |
| 7 | 并行核验 | `agents/continuity.ts`, `agents/review-question-groups.ts` | 非四维并行 | `arc/parallel-verify.ts` |
| 8 | 评测+RSI | 仅单测/流程测试 | 整块缺失 | `arc/eval/*` |
| 9 | Trace/预算 | `llm/agent-trajectory.ts`, `llm/text-call-evidence.ts` | 无预算熔断 | `arc/budget.ts` |

所有 Arc 新代码集中在 `packages/core/src/arc/`，便于与上游代码划清边界、便于后续 rebase 上游。

---

## 阶段 B 落地状态（2026-12-16）

实现方式：**在 core 内新增独立 `arc` 模块**，没有改动上游 `pipeline/runner.ts`。原因：上游管线写完即落盘、阶段不持久化，若直接改，作者确认闸门会和大量既有 flow 测试耦合。Arc 闭环先独立成型，再逐步接入。

| # | 项 | 已实现文件 | 测试 |
|---|---|---|---|
| 1 | 真相文件唯一事实源 + 版本；作者偏好分离 | `arc/truth.ts`（实体 version + 文件 revision，`persistTruth` 守卫）、`arc/author-memory.ts`（`<project>/arc-author/`，candidate/confirmed/rejected） | `arc-truth.test.ts` |
| 2 | 设定引用带版本失效 | `arc/citation.ts` | `arc-truth.test.ts` |
| 3 | 工具三级 + 防绕过 | `arc/tools.ts`（`tierForAction` 映射上游 `ActionRisk`）；`persistTruth` 从磁盘核验已确认提案 | `arc-proposal.test.ts`、`arc-truth.test.ts` |
| 4 | HITL 提案状态机 + 快照 + 人工已改阻断 | `arc/proposal.ts` | `arc-proposal.test.ts` |
| 5 | 章节长任务状态机，可续跑 | `arc/chapter-job.ts` | `arc-chapter-job.test.ts` |
| 6 | 四维审计 | `arc/audit.ts`（确定性断言 + 可注入 reviewer） | `arc-eval.test.ts` |
| 7 | 双层评测 + 最小 RSI | `arc/eval/cases.ts`（13 例）、`arc/eval/consistency.ts`、`arc/eval/rsi.ts` | `arc-eval.test.ts` |
| 8 | Trace / 预算熔断 | `arc/trace.ts` | `arc-chapter-job.test.ts` |
| 9 | 演示 | `arc/demo.ts`、`packages/cli/src/commands/arc.ts`（`inkos arc demo` / `inkos arc eval`） | `arc-chapter-job.test.ts` |

接入点：`packages/core/src/index.ts` 导出 `arc` 命名空间；CLI `program.ts` 注册 `arc` 子命令；根 `package.json` 加 `arc:test` / `arc:eval` / `arc:demo`。

**尚未做（不要写成已实现）：**
- 真实 LLM 适配器：目前只有 `ArcModel` 接口 + `ScriptedArcModel`（fake），还没包装 `llm/provider.ts`。
- 没有接入上游 `runner.ts` / Studio / Agent 工具表；上游 InkOS 管线仍按原逻辑运行。
- 草稿的结构化声明（`DraftClaims`）在生产环境需要模型抽取，目前由脚本提供；文本断言只覆盖“行首角色说出秘密关键词”这一种模式。
- LLM Judge 只有接口和确定性 fake judge；RSI 只有晋级门，没有自动生成补丁。
- trace 在撤销后重跑时会累计（第 2 章 8000 token = 两次运行之和）。

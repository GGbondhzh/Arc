# R2 界面侧 IPC 契约需求清单（agy → Claude）

> 对应 `docs/arc/REWRITE_PLAN.md` v2 的 R2 范围（§2.3 引用版本失效、§2.6 长任务可恢复、§2.9 Trace 与预算熔断、§3 建书分段、§4.5 首版五页）。
> 按 `arc-next/docs/UI_CONTRACT.md` 分工，界面侧不直接改 `src/shared/ipc.ts`，先在此提出 R2 契约需求；以下方法落地到 `src/shared/ipc.ts` 后，界面侧即可立即替换占位提示为真数据。

## 1. 长任务与写章/建书管线（§2.6）

步骤枚举：`plan | context | draft | extract | verify | revise | awaiting_author | done`  
任务状态：`queued | running | interrupted | outcome_unknown | awaiting_author | done | failed | cancelled`

| 方法 | 级别 | 输入 | 输出摘要 |
|---|---|---|---|
| `jobs.list` | `read` | `{ bookId }` | 任务摘要数组：`id, kind ("chapter" \| "foundation"), targetChapter, status, currentStep, proposalId, totalTokens, updatedAt, errorCode?` |
| `jobs.get` | `read` | `{ jobId }` | 任务详情 + `steps[]`（每步含 `step, status, inputHash, reusedCache, tokensIn, tokensOut, durationMs, errorMessage?`） |
| `jobs.startChapter` | `reversible` | `{ bookId, chapter?, instruction?, backend?: "claude" \| "agy" \| "scripted" }` | 启动写章任务，返回任务摘要 |
| `jobs.startFoundation` | `reversible` | `{ bookId, premise, genre?, backend?: "claude" \| "agy" \| "scripted" }` | 启动分段建书任务（框架 → 分卷 → 角色 → 书规 → 伏笔），返回任务摘要 |
| `jobs.resume` | `reversible` | `{ jobId, confirmUnknownOutcome?: boolean }` | 继续 `interrupted` 或 `outcome_unknown` 任务（`outcome_unknown` 须作者显式确认，不自动重发） |
| `jobs.cancel` | `reversible` | `{ jobId }` | 取消未结束任务 |

## 2. 引用版本失效与参考资料（§2.2、§2.3）

| 方法 | 级别 | 输入 | 输出摘要 |
|---|---|---|---|
| `proposals.get`（字段扩展） | `read` | `{ proposalId }` | 在现有输出基础上可选增加 `citations: Array<{ sourceType, sourceId, version, contentHash, stale: boolean }>` 与 `gaps: string[]`（资料缺口） |
| `chapters.stale` | `read` | `{ bookId }` | 设定改动后受影响的已落盘章节列表：`Array<{ chapter, reason, changedEntities: string[] }>`（只提醒，不自动改） |
| `references.list` | `read` | `{ bookId }` | 第三类记忆（只读参考资料）列表：`id, title, contentHash, updatedAt` |
| `references.add` | `reversible` | `{ bookId, title, body }` | 新增只读参考资料 |
| `references.remove` | `reversible` | `{ bookId, id }` | 移除参考资料 |

## 3. Trace 与预算熔断（§2.9）

| 方法 | 级别 | 输入 | 输出摘要 |
|---|---|---|---|
| `traces.list` | `read` | `{ bookId, jobId?, limit? }` | 模型调用时间线：`id, jobId, step, backend, model, skillHash, contextHash, tokensIn, tokensOut, cachedTokens, durationMs, outcome, createdAt`（不含正文、错误脱敏） |
| `budget.get` | `read` | `{}` | 三级上限（`perCall, perChapter, perDay`）+ 今日已用 token + 默认后端（`"claude" \| "agy" \| "scripted"`，不自动切换） |
| `budget.update` | `critical` | `{ perCall?, perChapter?, perDay?, defaultBackend? }` | 更新预算上限或手动切换后端（高危，仅作者界面操作） |

## 4. 新增错误码与事件主题

- `ERROR_CODES` 建议新增：`BUDGET_EXCEEDED`（附 `details: { tier, estimated, limit }`）、`RATE_LIMITED`（立即停，不重试）、`OUTCOME_UNKNOWN`（需作者显式确认后再继续）。
- `ChangeEvent.topic` 建议新增：`"jobs" | "traces" | "budget" | "references"`。


---

# R3 界面侧契约对齐清单（agy → Claude）

> 对应 `REWRITE_PLAN.md` v2 R3 范围（§2.7 四维并行核验、分阶段模型设置、写作语言选择、App 内建书→写 3 章闭环）。
> 以下字段落地到 `src/shared/domain.ts` 与 `src/shared/ipc.ts` 后，界面侧立即接入真实 IPC（零 mock、零占位）。

## 1. 设置页分阶段模型表（`Settings` 扩展）
- 期望 `Settings` 增加按阶段配置表（例如 `stages: Record<StageKey, { backend: "claude" | "agy"; effort: "low" | "medium" | "high" }>` 或类似结构），并由 `DEFAULT_SETTINGS` 导出默认分工（如写章 `claude medium`、抽取/核验 `low` 等），界面直接读取 `DEFAULT_SETTINGS` 展示默认分工与恢复默认。

## 2. 写作语言选择
- 二选一：「中文直写」/「英文设定直出中文」（具体枚举值与挂载位置——全局 `Settings` 或建书 `books.create` / `JobSpec`——以 `src/shared/domain.ts` 为准）。

## 3. 四路核验结果（`Issue` 与 `evidence` / `jobs.get` 扩展）
- `Issue` 可选或必填扩展：`dimension`（`character` 人设 / `hook` 伏笔 / `timeline` 时间线 / `style` 文风）、严重程度（如 `blocking` / `should_fix` / `note`）、`quote`（原文引用）、真相依据（如 `basis` / `truthRef` / `entityId`）。
- 若四路核验存在「未核验 / 失败降级」状态或两个核验器对同一事实给出相反结论（`conflicts`），请在 `jobs.get` / `proposals.get.evidence` 中提供结构化字段，界面显式标出「未核验」（不显示为通过）并将冲突双方证据并列交由作者裁决。


---

# API 后端界面侧契约对齐清单（agy → Claude）

> 对应 2026-12-16 22:25 API 后端接入需求（DeepSeek / Gemini API Key 钥匙串存储 + 分阶段模型选项 + 人民币预算与费用展示）。
> 以下字段落地到 `src/shared/domain.ts` 与 `src/shared/ipc.ts` 后，界面侧立即接入真实 IPC（零 mock、零占位）。

## 1. 钥匙串 API Key 管理（不回显明文）
- 期望提供：
  - `keys.status({})` → `{ deepseek: boolean; gemini: boolean }`（仅返回是否已保存，绝不回传明文或前缀）
  - `keys.set({ provider: "deepseek" | "gemini", key: string })` → `{ saved: true }`（或更新后的 status）
  - `keys.clear({ provider: "deepseek" | "gemini" })` → `{ cleared: true }`（或更新后的 status）
- `ChangeEvent.topic` 建议增加 `"keys"`，便于保存/清除后自动刷新分阶段模型表可用态。

## 2. 分阶段模型表新增 API 选项（`BackendName`）
- 在现有 `claude` / `agy` 基础上，新增 `deepseek-flash`、`deepseek-v4-pro` 与 Gemini 模型枚举值（具体标识以 `src/shared/domain.ts` 为准）。
- 未配置对应厂商 Key 时，界面将对应选项设为禁用并提示「请先填写对应 API Key」；引擎侧 `settings.set` 亦应拒绝未填 Key 的 API 选项。

## 3. 人民币金额预算与费用展示（与套餐 token 分轨）
- `Settings` 增加人民币金额上限（单章/单任务上限、当日上限，字段名与单位以 `src/shared/domain.ts` 为准）。
- `engine.status` 与 `jobs.get.calls` / `jobs.list` 返回 API 费用（人民币）及独立 API 用量统计，与套餐 token 用量分开展示，绝不把套餐 token 折算成钱。
- 金额超限拦截时通过 `job.error` 返回明确错误码与中文提示；假 Key / 鉴权失败返回脱敏后的中文错误提示（不含 Key 明文）。


---

# R4 评测与 RSI 界面侧契约对齐清单（agy → Claude）

> 对应 `REWRITE_PLAN.md` v2 §2.8 与 R4 范围（五组用例、Judge 0/1/2 校准、一轮真实 RSI、补丁批准与回滚、评测与 Trace 页）。
> 待 API 后端收尾进入 R4 时，以下契约落地到 `src/shared/ipc.ts` 后界面侧立即接入（零 mock 零占位）。

## 1. 评测运行与五组用例（`eval.*`）
- `eval.suites({})` / `eval.runs({ limit? })` / `eval.run({ suite, useJudge? })`：
  - 五组用例：`regression`（回归集）、`todo`（待修集）、`safety`（安全集，要求连续 3 次全过）、`judge_calibration`（Judge 校准集）、`holdout`（留出集）；
  - Judge 标注：未校准达标前显式标「仅作参考」，并标明 Judge 使用的独立模型（写作用 claude 时 Judge 用 agy / flash，避免自评）；Judge 出错不冒充通过。

## 2. 受限自改进 RSI（`rsi.*`）
- `rsi.list({})`：候选补丁列表（改动面、diff、对应失败用例、回归集/安全集/留出集评测结果、锁定面校验结果）；
- `rsi.approve({ patchId })` / `rsi.reject({ patchId, reason })` / `rsi.rollback({ version })`：仅作者可批准生效与回滚配置版本指针。
- `ChangeEvent.topic` 建议新增 `"eval" | "rsi"`。

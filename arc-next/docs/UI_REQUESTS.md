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

# R1 界面接口与分工

契约以 `src/shared/ipc.ts`（方法、错误码、事件）和 `src/shared/domain.ts`（事实类型、提案内容）为准。

## 分工（避免同文件冲突）
- **引擎侧（Claude）**：`src/shared/`、`src/engine/`、`src/main/`、`src/preload/`、`tests/`、`scripts/`、`package.json`、构建配置。
- **界面侧（agy）**：`src/ui/**`、`tests-ui/**`。需要改契约时，先在提交说明或 `docs/UI_REQUESTS.md` 里提出，不直接改 `src/shared/`。

## 调用
```ts
const r = await window.arc.request("proposals.confirm", { proposalId, contentHash });
if (!r.ok) show(r.error.code, r.error.message); else r.value.revision;
const stop = window.arc.onChange(({ topic, bookId }) => reload());
```
- 可预期的失败不抛异常，用 `error.code` 分支，`message` 是可直接显示的中文。
- 每次变更后会发事件；界面收到后重新拉取，不自己推算状态。

## 必须守住的交互规则
1. **确认按钮必须回传 `proposals.get` 给的 `contentHash`**，不要自己算。收到 `HASH_MISMATCH` 或 `STALE` 时重新加载，让作者重看，不自动重试。
2. 确认前要让作者看到全部变更：每条的前后对比，以及章节全文或差异。
3. `HUMAN_EDITED`：展示 `details.committed` 与 `details.current` 两份正文，说明“你改过这一章，所以没有撤销”。没有强制覆盖选项。
4. 撤销按钮只在 `commits.list` 里 `undoable` 为 true 的那条出现。
5. `ENGINE_RESTARTED`：结果未知。重新拉取后再让作者决定；确认和撤销重复提交是安全的。
6. 偏好候选不生效，确认后才生效；界面要把候选与已生效分开。
7. `engine.status.problems` 非空时醒目提示，不隐藏。

## R1 需要的页面
工作台（提案列表、差异、确认/驳回、提交记录、撤销）、真相（实体与版本历史、按修订号回看）、章节（阅读、修改）、偏好。
R1 没有写作模型，所以需要一个**手工新建提案**的入口：能新增或修改事实，并可附一章正文，够演示和验收即可。

R1 的接入已由 `a07d54fd` 完成。

# R2 界面（agy）

新增方法都在 `src/shared/ipc.ts`，`ERROR_CODES` 和实体类型没有变。开发时用脚本模型，不花额度：
```bash
ARC_NEXT_DATA_DIR=$(mktemp -d) ARC_NEXT_SCRIPTED=1 npm run dev
```
`engine.status.scripted` 为 true 时，界面要醒目标明“脚本模型，不是真实写作”。

## 页面
1. **新建书**：`books.create` → `jobs.start {kind:"foundation"}` → 跟踪进度 → 提案确认。
2. **工作台写章**：一个“本章方向”输入框（可空）和目标字数，`jobs.start {kind:"chapter"}`。进度用 `jobs.get` 的 `steps`，收到 `jobs` 事件就重新拉取。
3. **任务详情**：步骤、每次调用的 token 和耗时、上下文（用了什么、因超预算略去什么、资料缺口）、草稿预览、问题列表。
4. **提案页**：有 `evidence` 时显示引用、资料缺口和遗留问题；引用过期的标红。
5. **章节页**：`chapters.affected` 非空时提示哪些章节依据的设定后来改过，只提醒。
6. **资料**（`references.*`）和**设置**（`settings.*`）。

## 必须守住的规则
1. 任务状态以引擎为准，界面不自己推算下一步。
2. `interrupted`、`failed` 都给“继续”和“放弃”。`error.message` 直接显示。
3. **`outcomeUnknown` 为 true 时**，“继续”前必须让作者确认：“上一次请求已发出但没收到结果，继续可能重复计费”，同意后才传 `acknowledgeUnknown: true`。不能默认勾选，也不能自动继续。
4. 确认返回 `STALE` 且 `details.citations` 非空时，列出变了的依据，让作者选择“仍然确认”（传 `acknowledgeStale: true`）或重写。
5. 后端只能由作者在设置里切换，失败时不要自动换。
6. 额度显示 `quota.used / cap` 和 `today / limits.day`，只写 token，不折算成钱。

## 对 `UI_REQUESTS.md` 的答复
引擎已实现，界面里“待引擎契约”的占位可以全部换掉。名称以契约为准：

| 你提的 | 实际接口 |
|---|---|
| `jobs.startChapter` / `startFoundation` | `jobs.start`，用 `spec.kind` 区分。章号由引擎定，永远是下一章 |
| `jobs.resume.confirmUnknownOutcome` | `acknowledgeUnknown` |
| `jobs.cancel` | 运行中用 `jobs.stop`（可继续），已停下的用 `jobs.discard`（放弃） |
| 状态 `outcome_unknown` / `awaiting_author` / `done` | 任务字段 `outcomeUnknown`；`status: "ready"` 再看 `proposalStatus` |
| `chapters.stale` | `chapters.affected` |
| `references.add` | `references.save`（带 `id` 就是新版本） |
| `traces.list` | `jobs.get` 的 `calls` |
| `budget.get` / `update` | `settings.get` / `set`；已用量在 `engine.status.quota` |
| 后端 `scripted` | 不在设置里，只能用环境变量开启，避免作者误把脚本文字当成模型写的 |
| 错误码 `BUDGET_EXCEEDED` 等 | 没有新增。模型类错误在 `job.error.code`：`BUDGET`、`QUOTA_CAP`、`RATE_LIMITED`、`UNAVAILABLE`、`TIMEOUT`、`BAD_OUTPUT`、`CONTEXT_OVER_BUDGET`、`STOPPED`、`INTERRUPTED` |

R3 的验收要求全部在 App 内操作，所以建书、写章、继续/放弃、设置这四处是前提。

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

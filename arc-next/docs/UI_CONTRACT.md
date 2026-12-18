# R1 界面接口与分工

契约以 `src/shared/contract/<前缀>.ts`（各方法定义，经 `src/shared/ipc.ts` 统一导出，含错误码与事件）和 `src/shared/domain.ts`（事实类型、提案内容）为准。代码组织与扩展步骤见 [`../AGENTS.md`](../AGENTS.md)。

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

# R3 界面（agy）

契约先行，引擎随后跟上。`Settings` 的形状变了：去掉了 `backend` 和 `effort`，换成 `stages`、`language`，所以 `SettingsPanel.tsx` 需要改。

## 1. 设置页
- **分阶段模型表**：每行一个阶段（顺序用 `STAGES`），两列下拉：后端、思考档位，保存时整体 `settings.set`。

| 阶段 | 显示名 | 默认 |
|---|---|---|
| `foundation.frame` | 建书：框架与分卷 | claude / medium |
| `foundation.cast` | 建书：角色与伏笔 | claude / medium |
| `localize` | 资料译英（仅英文设定模式） | claude / low |
| `plan` | 本章规划 | claude / medium |
| `draft` | 写正文 | claude / medium |
| `extract` | 登记变化 | claude / low |
| `revise` | 修订 | claude / medium |
| `review` | 四路核验 | claude / low |

- （已作废：API 后端现已接入，见文末“API 后端界面”。）
- **写作语言**：两个单选。`en-zh`“英文设定，直接写中文（默认）”，`zh`“全程中文”。说明文字：“只影响规划、写正文和修订。故事事实始终用中文保存，方便你审阅。改动从下一个任务起生效。”
- 给一个“恢复默认”按钮，用 `DEFAULT_SETTINGS`。

## 2. 核验结果（提案页和任务详情）
- `reviews` 是四路语义核验：`checked` 显示“已核验，N 条意见”；**`unverified` 显示“未核验”和原因，用警示色，不能显示成通过**；`discarded` 大于 0 时小字说明“另有 N 条因引文对不上已作废”。
- `issues` 按 `dimension` 分四组（人设 / 伏笔 / 时间线 / 文风），组内按 `block`、`should_fix`、`note` 排。标明来源：`rule`“规则”，`model`“模型意见，仅供参考”。有 `quote` 就显示原文。
- `code` 为 `REVIEW_CONFLICT` 的是两个核验器结论相反，双方说法都在 `message` 里，由作者判断。

## 3. 确认时的阻断
确认返回 `CONFLICT` 且 `details.issues` 非空：列出阻断项，让作者填写理由后带 `overrideReason` 再次确认。理由必填，不预填。可能同时需要 `acknowledgeStale`，两个参数可以一起传。

## 4. 进度
多了步骤 `localize` 和并行的四个 `review.*`。并行步骤可能同时处于 `running`，不要只看最后一步。`calls` 多了 `effort`。英文模式下 `plan` 的内容是英文，人名和章名是中文。

# API 后端界面（agy）

契约先行，引擎随后跟上。后端清单、显示名、可选档位和必须显示的说明都在 `src/shared/domain.ts` 的 `BACKENDS`，**不要在界面里另写一份**。默认分工没有变，“恢复默认”仍然全部回到 claude。

## 1. 分阶段表
- 后端下拉用 `Object.entries(BACKENDS)`，按 `billing` 分两组：“套餐”“API（按量付费）”。原来的禁用项 `api` 已删除。
- 档位下拉用 `BACKENDS[backend].efforts`。DeepSeek 只有 low / high / max（它会把 medium 悄悄当成 high，所以不提供），Gemini 和套餐是 low / medium / high。切换后端时用 `effortFor(backend, effort)` 选新档位，它不会自动选更贵的。
- `note` 不为空时，选中该后端的行下面直接显示（Gemini 免费层会把内容用于改进产品），不能只放在悬停提示里。
- 选了 API 后端而 `keys.status` 里对应的 `provider` 是 false：该行提示“还没有填写 DeepSeek / Gemini 的 API key”。仍允许保存，但开始或继续任务会被引擎拒绝：`INVALID`，`details.missingKeys` 是缺的服务商，`message` 可直接显示。**不会自动改用套餐。**

## 2. API key
- DeepSeek、Gemini 各一行：状态“已保存在本机 / 未填写”，`<input type="password" autocomplete="off">`，“保存”“删除”。
- `keys.set { provider, key }`、`keys.remove { provider }`、`keys.status {}` 都只返回 `{ deepseek: boolean, gemini: boolean }`。**没有读回 key 的接口**，界面也不要显示掩码或末四位。
- 请求返回后立刻清空输入框（成功失败都清）。key 不进 localStorage、日志、错误提示，也不放进会保留的全局状态。
- 说明文字：“用 macOS 钥匙串加密后存在这台电脑上，只在调用模型时取用。”macOS 可能弹窗询问是否允许访问钥匙串，这是正常的。
- 保存失败返回 `KEY_STORE`，`message` 可直接显示。key 变化会广播 `{ topic: "keys" }`。
- 保存只检查格式，不联网验证。key 无效时，第一次调用会报 `UNAVAILABLE`。

## 3. 金额预算与用量
- `Settings` 新增 `api: { jobCny, dayCny, cnyPerUsd }`：单章（或单次建书）上限、当天上限、汇率，默认 5 / 20 / 7.2。0 表示只允许不花钱的调用。**`settings.set` 必须带上 `api`**，否则 `INVALID`。
- `limits` 只管套餐 token，`api` 只管 API 金额。界面上分两块，不要相加或互相折算。
- `engine.status.apiSpend`：`todayCny`（对照 `api.dayCny`）、`totalCny`、`peak`（DeepSeek 现在是否按高峰价）。
- 任务：`job.tokens` 现在只含套餐 token，API 花费看 `job.apiCny`。
- `jobs.get.calls[]` 新增 `thinking`（思考 token，**已包含在 `output` 里**，不要再加一次）和 `costCny`（null = 套餐调用）。`cacheRead` 是缓存命中。状态为 `unknown` 时 `costCny` 是按最坏情况记的，标“按上限估计”。
- 金额很小，请显示 4 位小数（如 ¥0.0312）。0 元的 Gemini 调用显示“¥0（免费层）”。
- 金额超限的错误码也是 `BUDGET`，`message` 里写明了金额和上限。价格按调用时的汇率记账，之后改汇率不影响旧账。
- 说明文字：“金额按官网定价估算，以服务商账单为准。”法定节假日 DeepSeek 按非高峰计价，Arc 不认识节假日，会按高峰价多估。

## 4. 对 `UI_REQUESTS.md`（API 后端一节）的答复
- 删除用 `keys.remove`，不是 `keys.clear`。三个方法都返回最新状态。`topic: "keys"` 已加。
- 没填 key 时把选项设为禁用可以，但**已经选中的不能被清掉或自动换掉**，要保留并提示。
- `settings.set` **不因缺 key 而拒绝**：否则作者删掉 key 之后，连改语言或上限都保存不了。缺 key 在开始/继续任务时拦截，此时还没有花任何额度。

# R4 界面：评测页与 Trace 页（agy）

字段以 `src/shared/ipc.ts` 为准。事件：`{ topic: "evals" }`，收到后重新读取。**`scripted: true` 的运行必须标“脚本结果，不代表质量”**，不能和真实结果画在一起比较。

## 1. 评测页
- **运行**：勾选分组（回归 / 待修 / 安全 / 留出）、轮数 1–3、后端与档位。**默认选 `deepseek-flash` / `low`**（作者规则：测试用 flash），没填 key 会收到 `INVALID` + `missingKeys`。同一时间只能有一个运行；运行中给“停止”。
- **历史**：`evals.list`。显示通过数、token、金额、后端、调教版本。`safetyStable` 为 true 才写“安全集连续 3 次全过”；null 写“未满 3 轮”。
- **详情**：`evals.get`，按分组再按步骤列出，失败项展开 `problems`。待修集失败是预期的，不用红色。
- `casesHash` 不同的两次运行不能对比。

## 2. 改进（RSI）
- 基线必须是四组全跑、3 轮、已完成的运行。有失败项时显示“提一处改进” → `evals.improve`。它会先提补丁，再用同一后端把四组重跑 3 轮，花费大约是基线的同等金额，**点击前写明**。
- `tuning.list`：版本列表。候选版本展示 `patch`（改了什么）、`reason`、`gate`：修好了哪些、`problems`、留出集前后通过数。**`gate.problems` 非空时批准按钮禁用**，引擎也会拒绝。
- 批准、拒绝、回滚都要二次确认。留出集只给作者看，说明文字：“提补丁的模型看不到留出集的题目和失败原因，只有验收时才跑。”

## 3. Judge 校准
- `judge.samples` 列出样本，作者读正文（`judge.text`）后打 0 / 1 / 2。**作者没打分之前不要显示 Judge 的分数**，避免被带偏。
- **问题清单**：`judged.issues`，按 `must`（必须改）、`better`（可以更好）分组，每条显示 `aspect`（plot 情节 / character 人物 / dialogue 对白 / prose 文笔 / pace 节奏）、`problem`、原文 `quote` 和 `suggestion`，点击引文定位到正文。同样要等作者打分之后才显示。
- `calibration.ready` 为 false 时，凡是出现 Judge 分数的地方都标“仅供参考”，并显示 `needed`。
- “添加样本”可以从已确认章节带入正文，`writer` 选写它的后端。Judge 不给同一家写的样本打分。

## 4. 抽取复测
- 已确认章节上给“重新登记试试（不改动书）” → `evals.replay`。详情里 `replay` 逐个人物对比前后备注，`backgroundKept` 为 false 标红。

## 5. Trace 页
- 入口在章节或任务上，数据就是 `jobs.get`：用 `steps` 的起止时间画时间线（并行的四个核验并排），每个步骤下挂它的 `calls`。
- 每次调用显示：后端、模型、档位、输入 / 缓存 / 输出 / 思考 token、金额或套餐 token、耗时、状态、错误，以及 `skillHash`、`contextHash` 前 8 位和 `tuning` 版本号。不显示提示词正文。
- 顶部合计：套餐 token（`job.tokens`）与 API 金额（`job.apiCny`）分开。

## 6. 资料上限
`DEFAULT_SETTINGS.contextTokens` 由 14,000 调到 20,000。已经保存过设置的作者不会自动改变，界面不要替他改。

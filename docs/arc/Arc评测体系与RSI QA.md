# Arc 评测体系与 RSI 链路：实现细节与面试 QA

> 结构参考《CRM 评测体系与 RSI 链路》：评测体系 → RSI 链路 → 面试 QA。
> 内容基于 `arc/core` 代码（阶段 N 收官：merge `709e8553` 之后）；阶段 F、I、J、L、N、P 重跑 `arc:eval`（确定性层）都是 13/13；阶段 P 用套餐后端实跑真实 Judge 为 5/13。**数字只写实际跑出来的**；没做的写 **未实现**，没测的写 **XX（未测）**。
> 代码：`packages/core/src/arc/eval/`（`cases.ts`、`consistency.ts`、`rsi.ts`）。测试：`packages/core/src/__tests__/arc-eval.test.ts`。

---

# 一、一致性评测体系

## 1. 问题与目标

审计规则在变（新增断言、调宽限期、开关维度），每次改动都可能：

- 漏拦：本该拦的没拦住；
- 误拦：不该拦的拦了，打扰作者。

评测要回答：**这一版审计配置，对已知的一致性错误是否全部拦截，同时对合法写法零误报**，并且结果可以重复。

## 2. 评测集构建

- 每个样例由四部分组成：一份真相文件、一份章节草稿（正文 + ops + claims + citations）、作者文风规则、期望的审计 code 集合。
- 判定方式是 **集合相等**：多报算误报，少报算漏报，都是失败。
- 每类错误都配一个 “看起来像但合法” 的反例，专门防误报。
- 样例是 TS 代码（`consistencyCases()`），可以版本化、可以重复构造，不依赖模型和网络。

## 3. 场景与样例（13 例）

| id | 场景 | 期望 code |
|---|---|---|
| clean | 正常推进 | （空） |
| leak-text | 林烬在对白里说出自己不知道的身世 | knowledge_leak |
| leak-claim | 结构化声明林烬知道秘密 | knowledge_leak |
| leak-learned | 同章先得知再说出 | （空，反例） |
| item-nowhere | 凭空拿出玉佩 | item_from_nowhere |
| item-gained | 同章获得后使用 | （空，反例） |
| timeline-regress | 新事件日期早于已有事件，且未标倒叙 | timeline_regression |
| timeline-flashback | 标记为倒叙的早期事件 | （空，反例） |
| hook-forgotten | 第 4 章仍未回收第 3 章到期的伏笔 | hook_forgotten |
| hook-resolved | 第 4 章回收伏笔 | （空，反例） |
| banned-word | 出现作者已确认的禁用词 | banned_word |
| stale-citation | 引用的门规设定已改到 v2 | stale_citation |
| invalid-op | 失去一件从未持有的物品 | invalid_truth_op |

覆盖：五类阻断错误（人设泄漏、物品凭空、时间线倒退、伏笔遗忘、引用失效），加上非法 op 和文风；正例 7 个，反例 / 干净样例 6 个。

## 4. 指标定义

| 指标 | 计算 | 当前实测 |
|---|---|---|
| 样例通过数 | 断言层集合相等，且（启用时）Judge 通过 | 默认配置 **13/13** |
| 可重复性 | 同一输入跑两次结果完全相等 | 测试断言通过（`is repeatable`） |
| 真实草稿上的拦截率 / 误拦率 | 需要真实模型产出的草稿加人工标注 | XX（套餐后端只跑过 1 章，审计 pass，样本不足以算率） |
| 真实 LLM Judge 与断言层一致率 | 套餐后端 claude-cli（opus / medium），13 例 1 次运行 | **5/13**（0 次 Judge 出错；87.8s；token 12770/3820）（实测记录：`docs/arc/SMOKE_CLAUDE_CLI.md`） |

前后比较只在同一批样例、同一版断言代码下进行。

## 5. 断言与 Judge 分工

- **断言层**（`auditDraftDeterministic`）：不解析自由文本语义，只比对结构化 claims、ops、truth 和少量文本模式。任一断言失败，样例即失败。
- **Judge 层**（`ArcJudge` 接口，可注入），只能否决、不能放行断言失败。有三种模式：
  - `none`：只跑断言层；
  - `fake`：确定性替身 `fakeJudge`，检查审计 verdict 是否和 “是否预期有阻断问题” 一致，实测 13/13，结果上标注 `fake-verdict-judge`，不冒充 LLM；
  - `llm`：**真实 LLM Judge**（阶段 L，`arc/eval/llm-judge.ts` 的 `createLLMJudge`）。它复用阶段 F 的模型适配器和上游传输层，temperature 0，输入是真相摘要、草稿、ops 和确定性审计结论，输出 `{ pass, score 0–1, rationale }` JSON，按 schema 校验，失败时修复 1 次。
- **Judge 失败不冒充通过**：调用出错或输出仍不合格时，该用例记为 `judge.error = true`、不通过，并写进 `run.judgeErrors`，但**不会**写进回归集（基础设施故障不算语义回归）。测试：Judge 对每个用例都抛错时，通过数是 0/13。
- **没有模型配置时**：`llm` 模式返回 503 `ARC_MODEL_UNAVAILABLE`，确定性层（`none`）照常可用。
- 真实 LLM Judge 已用套餐后端（本机 claude CLI，不需要 API Key）实测 1 次：**5/13 通过**，0 次出错。否决集中在伏笔 `jade_origin` 的截止章语义上（Judge 认为截止章没回收、或逾期后才回收都应该报，确定性规则不报），另外 `leak-claim` 被判为误报，因为 Judge 输入里没有 claims。这说明 Judge 能独立否决，也暴露了评分标准要校准；**不为提高通过率改样例**。API Key 后端的 Judge 仍只用 mock 测过。Rubric 多维打分（0/1/2 分制）：**未实现**。

## 6. Judge 校准 / 线上抽检

**未实现**。真实 Judge 已有，但没有校准样本（人工标注对照），也没有线上流量。

---

# 二、RSI 最小闭环

## 1. 问题与目标

让 “调审计参数、改提示词、改召回策略” 这类改动有一道自动的门：**不退化才晋级**。补丁能改什么必须事先锁定，不能动断言代码、真相文件 schema 和落盘路径。

## 2. 模块设计（已实现部分）

| 模块 | 实现 |
|---|---|
| 可调配置 | `ArcTunableConfig`：audit（检查开关、hookGraceChapters）、retrieval（settingSearchLimit）、prompt（promptSuffix） |
| 补丁 | `ArcPatch { id, rationale, changes: { "点路径": 值 } }` |
| 可编辑面白名单 | `EDITABLE`（`rsi.ts` L33），每个路径带取值校验 |
| 回归集 | `recordRegressions` 把失败样例按 id 去重追加到 JSON 文件；`loadRegressionSet` 读回 |
| 晋级门 | `evaluatePatch`（L68）：在 “评测集 ∪ 回归集” 上分别跑 baseline 和 candidate |
| 补丁自动生成（由模型提出补丁） | **未实现** |
| 经验库 | **未实现** |
| 持久化（阶段 L） | `arc/eval/store.ts`：`<项目>/.inkos/arc-eval/` 下存回归集、评测历史（`runs/index.json` + 每次一个文件）、RSI 状态（`rsi-state.json`：生效配置 + 决策历史） |
| 评测面板（阶段 N，agy） | `packages/studio/src/pages/ArcEvalPage.tsx`：评测明细、历史、回归集、RSI 试跑；截图 `docs/arc/screenshots/arc-final-eval.png`。注意：面板上的 “LLM 语义 Judge” 选项仍标为 “未实现”，但后端阶段 L 已实现（没有模型时返回 503），这个文案需要前端更新 |
| Studio 端点（阶段 L） | `packages/studio/src/api/arc-eval-routes.ts`：`POST /api/v1/arc/eval/run`、`GET history`、`GET runs/:runId`、`GET regressions`、`GET rsi`、`POST rsi/evaluate` |

## 3. 单轮流程

```mermaid
flowchart LR
  P[补丁 ArcPatch] --> W{改动路径都在<br/>EDITABLE 白名单内<br/>且取值合法?}
  W -- 否 --> R1[拒绝：ARC_PATCH_LOCKED / INVALID]
  W -- 是 --> B[baseline 跑 评测集∪回归集]
  B --> C[candidate 跑 同一批样例]
  C --> G{有 baseline 通过、<br/>candidate 失败的样例?}
  G -- 有 --> R2[拒绝：列出回归样例 id]
  G -- 无 --> N{通过数下降?}
  N -- 是 --> R3[拒绝]
  N -- 否 --> OK[晋级：返回新配置]
```

## 4. 可编辑面与锁定规则

- 可编辑：
  - `audit.hookGraceChapters`（0–5 的整数）；
  - `audit.checks.{persona,hook,timeline,style}`（布尔）；
  - `retrieval.settingSearchLimit`（1–12）；
  - `prompt.promptSuffix`（≤2000 字）。
- 锁定：其余所有路径，包括严重度映射、断言代码、truth schema、落盘守卫。
- 测试：试图改 `audit.severityOverrides` 会被拒（`locked surface`）；`settingSearchLimit: 999` 会被拒。

## 5. 晋级标准

在 “评测集 ∪ 回归集” 上同时满足两条：

1. 没有任何样例 “baseline 通过、candidate 失败”；
2. 通过数不下降。

## 6. 实测（来自 `arc-eval.test.ts`，均为实际断言通过的结果）

| 场景 | baseline | candidate | 结果 |
|---|---|---|---|
| 关闭 persona 检查（用来生成回归样本） | 13/13 | 10/13，失败：item-nowhere、leak-claim、leak-text | 3 个失败样例写入回归集；再写一次新增 0 个（去重） |
| 补丁：关闭 timeline 检查 | 13/13 | 回归：timeline-regress | **拒绝** |
| 补丁：改锁定路径 `audit.severityOverrides` | — | — | **拒绝**（locked surface） |
| baseline `hookGraceChapters=1` → 补丁改为 0 | 12/13（失败：hook-forgotten） | 13/13 | **晋级** |
| 补丁：promptSuffix + settingSearchLimit=5 | 13/13 | 13/13 | **晋级**（中性补丁） |
| 补丁：settingSearchLimit=999 | — | — | **拒绝**（取值不合法） |

说明：prompt 和 retrieval 补丁在当前确定性评测里不会改变结果，所以只能证明 “不退化”，不能证明 “有提升”。它们的真实效果是 XX（未测，需要真实模型）。

## 7. 发布与回滚

阶段 L 起，`POST /api/v1/arc/eval/rsi/evaluate` 会记录每次决策（是否晋级、是否应用、回归样例 id、baseline / candidate 通过数）。只有 **晋级成功且请求显式带 `applyIfPromoted: true`** 时，才会改动项目的生效配置，体现“作者最终决策”。生效配置会进入 Studio 的章节任务（审计配置、设定检索条数、提示词后缀；测试验证了提示词后缀能传到模型上下文）。配置回滚（恢复到某次决策之前）、灰度：**未实现**（可以再提交一个反向补丁，同样要过晋级门）。

---

# 三、面试 QA

**Q1：为什么判定用 “集合相等” 而不是 “包含期望 code”？**
只看包含的话，误报会被放过。写作场景里误拦直接打扰作者，所以多报也算失败。每类错误都配反例样例，就是为了让误报可以被测出来。

**Q2：只有 13 个样例，够吗？**
不够做统计结论，只够做规则回归门禁。它保证已知错误类型不退化。真实草稿上的拦截率需要真实模型产出的草稿和人工标注，目前是 XX（未测）。扩充方式：线上被作者 override 或推翻的审计结论，经过人工标注后进入回归集（流程 **未实现**，`recordRegressions` 已经提供写入能力）。

**Q3：真实 Judge 怎么保证不 “放水”？**
三层保证：
1. Judge 只能否决：`runConsistencyEval` 要求断言层先通过；
2. 输出必须通过 schema 校验，失败修复 1 次，仍不合格就记为 Judge 出错，用例不通过；
3. Judge 出错不写进回归集，避免把基础设施故障当成规则回归。

真实评分：套餐后端实测 5/13（1 次运行），分歧原因见 “断言与 Judge 分工”，需要校准后再看一致率。

**Q4：RSI 怎么防止 “为了过评测把检查关掉”？**
关检查属于可编辑面，但一关就会让对应正例失败，比如关 timeline 会让 timeline-regress 失败，晋级门直接拒绝。真正危险的路径（严重度、断言代码、落盘守卫）根本不在白名单里。

**Q5：回归集会不会无限增长、拖慢评测？**
目前每例都是纯函数，13 例在毫秒级（`arc-eval.test.ts` 10 个用例实测约 11ms）。规模上去之后的分层抽样：**未实现**。

**Q6：和 CRM 评测体系的差别？**
CRM 文档里有负分制、pass^k、Judge Rubric、线上抽检。Arc 目前实现了：确定性断言层、Judge 接口加真实 LLM Judge（只用 mock 测过）、回归集、晋级门，以及评测历史和 RSI 决策的持久化与 Studio 端点。pass^k（多次采样都通过才算通过）对确定性断言没有意义，要等真实模型接入后才需要（**未实现**）。

# Arc 架构与面试深度 QA 指南

> 结构参考《CRM 架构与面试深度 QA 指南》：每题按 “考察意图 / 机制与取舍 / 代码位置 / 追问 / 回答范式” 展开。
> 内容只写 `arc/core` 真实存在的代码（阶段 N 收官：merge `709e8553` 之后）。路径默认相对 `packages/core/src/`。没做的写 **未实现**，没测的写 **XX（未测）**。
> 贡献边界：凡标 “上游” 的都是 InkOS 原有能力；标 “Arc” 的才是本次魔改。

## 目录

- **技术九问**
  - T1 真相文件为什么是唯一事实源
  - T2 工具三级与 “模型无法绕过确认”
  - T3 HITL 提案状态机
  - T4 快照撤销与 “人工已改” 阻断
  - T5 章节长任务状态机与断点续跑
  - T6 四维审计：确定性断言先行
  - T7 作者偏好记忆与故事事实分离
  - T8 设定引用的版本失效
  - T9 Trace 与单章预算熔断
- **业务五问**
  - B1 一分钟介绍 Arc
  - B2 为什么是写作场景、为什么借 CRM 方法论
  - B3 你的贡献边界是什么（AGPL）
  - B4 作者体验：Agent 会不会太烦人
  - B5 完成度与技术边界怎么答

---

# 技术九问

## T1 真相文件为什么是唯一事实源

**考察意图**：长篇写作里，模型最容易出的错是 “自己编事实”。面试官想看你怎么把事实和推理分开。

**机制与取舍**

- 故事事实（角色、设定、秘密、伏笔、时间线）全部放在 `<book>/arc/truth/story_truth.json`，由 zod schema 强校验。
- 每个实体带 `version`，整个文件带 `revision`。
- 变更只能用结构化 ops 表达（如 `character.learn`、`hook.resolve`、`timeline.add`）。`applyTruthOps` 是纯函数：同一组 ops 作用在同一份 truth 上，结果确定，方便哈希比对。
- 取舍：上游 InkOS 的真相文件是 Markdown（`current_state.md`、`pending_hooks.md` 等），可读性好但难以做确定性断言。Arc 选择 JSON 结构化，代价是和上游 Markdown 真相文件暂时并存、没有打通（**未实现** 双向同步）。

**代码位置**

- Arc：`arc/truth.ts`（`StoryTruthSchema`、`TruthOpSchema`、`applyTruthOps` L129、`initTruth` 拒绝重复播种）
- 上游对照：`interaction/truth-authority.ts` 五级分类，`pipeline/chapter-truth-validation.ts`

**追问**

- 问：模型想加一个新角色怎么办？
  - 答：在草稿里带上 `character.upsert` op，走提案。作者确认后才写入。
- 问：两个提案同时基于 revision 5 怎么办？
  - 答：先提交的把 revision 推到 6，后一个在 `persistTruth` 里因为 `baseRevision !== current.revision` 报 `ARC_PROPOSAL_STALE`。有测试覆盖（`arc-proposal.test.ts` “rejects a stale proposal”）。

**回答范式**

> “我把事实和推理拆成两份东西：事实只存在带版本的 JSON 真相文件里，模型产出的只是对它的结构化变更提案。变更函数是纯函数，所以可以用哈希验证‘落盘的就是作者确认的那份’。”

---

## T2 工具三级与 “模型无法绕过确认”

**考察意图**：对应 CRM 的 MCP 工具契约与写入白名单。重点在于 “门” 放在哪一层。

**机制与取舍**

- 三级定义：
  - `read`（read_truth / search_settings / list_proposals）：任何调用方自动执行；
  - `propose`（propose_chapter / revise_proposal）：模型可用，只产生提案；
  - `commit`（commit_proposal）：只有 author 能调用。
- `toolsForCaller("model")` 根本不会把 commit 工具暴露给模型。
- 双保险：就算调用方是 author，`ProposalStore.commit` 也要求提案状态是 `confirmed`。最底层的 `persistTruth` 还会 **重新从磁盘读提案记录**，核验 status=confirmed、baseRevision 一致、新 truth 的哈希等于 “旧 truth + 该提案 ops”。所以内存里伪造一个 `status: "confirmed"` 的对象没有用。
- `tierForAction` 把上游 `ActionRisk` 映射到这三级：read→read，recoverable-write→propose，destructive-write 或 requiresConfirmation→commit。
- 取舍：上游允许按 profile 策略自动执行可恢复写；Arc 对真相文件不允许，统一走提案。

**代码位置**：`arc/tools.ts`（`tierForAction` L21、`invokeArcTool` L74）、`arc/truth.ts` `persistTruth` L189；上游 `harness/runtime.ts` `isActionAuthorized`。

**测试**：
- `arc-proposal.test.ts` “never offers or runs commit tools for a model caller”：模型调 commit 被拒，返回 `ARC_TOOL_FORBIDDEN`；
- `arc-truth.test.ts` “persistTruth guard”：伪造状态、没有提案、内容不一致三种情况都被拒。

**追问**

- 问：如果模型能直接写文件系统呢？
  - 答：那已经超出工具层的防线。Arc 目前的威胁模型是 “模型只能通过工具表行动”；进程级沙箱 **未实现**。

---

## T3 HITL 提案状态机

**机制**

```
draft → audited → awaiting_author → confirmed → committed → reverted
          ↑↓ revise（回到 draft 重新审计）
任意提交前状态 → rejected
```

- 迁移表 `TRANSITIONS` 是唯一事实；非法迁移抛 `ARC_ILLEGAL_TRANSITION`。每次迁移都追加 `history`（from / to / actor / 时间 / 备注）。
- `authorDecide` 只接受 `actor: "author"`。如果审计里还有 blocker/major，作者必须在 `overrideIssueCodes` 里逐条点名才能确认，并记录到 `authorOverrides`。作者拥有最终决策，但必须显式承担。
- 确认之前，章节文件和真相文件都不会被写。

**代码位置**：`arc/proposal.ts`（`TRANSITIONS` L22、`authorDecide` L125）。

**写章关卡（阶段 J）**：`POST /api/v1/books/:id/arc/chapters/write-next`，以及旧的 `/write-next` 带 `mode:"arc"` 时，都会跑到 `await_author` 为止，确认前真相文件和章节文件都不变。不带 mode 的旧请求完全走上游 `PipelineRunner`。同一本书有进程内防重入锁，运行中再触发返回 409 `ARC_JOB_RUNNING`。测试：`packages/studio/src/__tests__/arc-write-gate.flow.test.ts`。

**HTTP 层**：`packages/studio/src/api/arc-routes.ts` 的 approve / reject / undo 在服务端固定以 `actor: "author"` 调用，客户端传的 actor 被忽略。approve 不直接写 truth，而是推进 job 的 persist 阶段，或调用 `ProposalStore.commit`，最终都由 `persistTruth` 从磁盘核验。阻断冲突未豁免时返回 422，人工改过后 undo 返回 409。测试：`packages/studio/src/__tests__/arc-api.test.ts`（9 个用例）。

**测试**：`arc-proposal.test.ts` 覆盖了这几点：迁移合法性、模型不能确认、有冲突时不点名不能确认、确认前不写文件。

---

## T4 快照撤销与 “人工已改” 阻断

**考察意图**：对应 CRM 的 “字段级一键撤销快照”，以及 “撤销不能覆盖人的修改”。

**机制**

- `commit` 的顺序：
  1. 写快照（提交前的 truth + 章节文件原文，可能为空）；
  2. 调用 `persistTruth` 写 truth；
  3. 写章节文件；
  4. 记录章节内容的 sha256。
- `revert` 先比较磁盘上章节文件的哈希和提交时记录的哈希，不一致就抛 `ARC_HUMAN_EDITED`，什么都不改。一致时用快照恢复 truth，恢复或删除章节文件。
- 只能撤销最新一次提交（`ARC_REVERT_NOT_LATEST`），避免把后续提交的事实一起抹掉。
- 崩溃恢复：如果 truth 已经推进到该提案的结果但状态还没标 committed，再次 commit 只补记录，不重复应用 ops。

**代码位置**：`arc/proposal.ts` `commit` L143、`revert` L170；`arc/truth.ts` `persistTruth` 的 revert 分支。

**测试 / 演示**：`arc-proposal.test.ts` “blocks revert when a human edited the chapter”；`arc:demo` 第 3 章输出 `ARC_HUMAN_EDITED`。

**边界**：快照粒度是整份 truth 加单章文件，不是字段级。快照也不清理（**未实现** 保留策略）。

---

## T5 章节长任务状态机与断点续跑

**机制**

- 阶段：`outline → draft → audit ⇄ revise → await_author → persist → state_update → done`。
- 每进入一个阶段都写 `arc/jobs/chapter-XXXX.json`。大纲存在 job 里，草稿存在提案里，所以续跑时不会重复调用模型。
- “模型说完成” 不是终态：job 会停在 `await_author`，状态为 `awaiting_author`。反复运行也不会前进，直到作者确认（→ persist）或拒绝（→ rejected）。
- 审计阶段是幂等的：已经 audited 的提案，续跑时复用记录下来的报告。
- 修订次数达到上限（`maxRevisions`，默认 2）仍有冲突时，挂起交给作者裁决。
- 已撤销的提交会让该章重新开放，从 outline 重跑。

**代码位置**：`arc/chapter-job.ts` `runChapterJob` L63、`decideChapter` L190。

**测试**：`arc-chapter-job.test.ts`：
- “resumes from the persisted stage”：在 revise 阶段注入网络错误，续跑后模型调用序列是 outline / draft / revise / revise，没有重复调用大纲和草稿；
- “parks at await_author”。

**边界**：单进程运行，没有分布式锁。上游有书级锁 `state/manager.ts` `acquireBookLock`，Arc job **未接入**。

---

## T6 四维审计：确定性断言先行

**机制**

| 维度 | 断言 | 严重度 |
|---|---|---|
| persona | `knowledge_leak`：角色说出自己不知道的秘密（结构化 claims，或 “行首角色名 + 说话标记 + 秘密关键词”）；`item_from_nowhere`：使用未持有的物品 | blocker |
| hook | `hook_forgotten`：伏笔超过 `dueByChapter + hookGraceChapters` 仍未回收 | major |
| timeline | `timeline_regression`：非倒叙事件的日期早于已有最晚日期 | blocker |
| style | `banned_word`（只用作者已确认的禁用词）、`sentence_too_long` | minor |
| truth | `invalid_truth_op`、`stale_citation` | blocker / major |

- 同章内先 `character.learn` / `character.gain` 再使用，不算违规（有反例用例防误报）。
- 每条 issue 带证据：原文行号和引文，加上 truthRef（实体 id + version）。
- 有 blocker/major 时判定 `needs_author`。
- `runAudit` 在确定性断言之后用 `Promise.allSettled` 并行跑可注入的 reviewer。reviewer 只能追加问题；单个 reviewer 失败只记一条 `reviewer_unavailable`，不影响整体。

**代码位置**：`arc/audit.ts`（`auditDraftDeterministic` L203、`runAudit` L214）。

**取舍与边界**：确定性断言只有在 claims 结构化时才可靠。生产环境的 claims 由真实模型适配器抽取（`arc/llm-adapter.ts`：正文与抽取分两次调用，抽取用 temperature 0、zod 校验、1 次修复重试；仍失败就报 blocker `extraction_failed`，不让没抽到事实的草稿默默通过）。抽取质量：套餐后端（claude CLI）实测 1 章，一次抽取就通过校验（10 个 ops），统计值 XX（样本不足）；CLI 后端不支持 temperature；文本启发式只覆盖一种对白写法，召回率 XX（未测）。

---

## T7 作者偏好记忆与故事事实分离

**机制**：作者偏好存在项目级 `<project>/arc-author/preferences.json`，和书内的 `arc/truth/` 物理隔离。条目有三种状态：candidate / confirmed / rejected。Agent 只能调用 `suggest`，产生 candidate；作者 `set` 直接写入 confirmed，或用 `decide` 裁决 candidate。`styleRules()` 只返回已确认的条目。

**代码位置**：`arc/author-memory.ts`（`AuthorMemory` L30、`styleRulesFrom` L78）。

**测试 / 演示**：`arc-truth.test.ts` “author memory is separate”；`arc:demo` 开头 “仿佛” 是候选，不参与审计。

**对照 CRM**：对应 Mem0 的 “偏好 vs 事实” 分轨。Arc 没有接向量检索，偏好的语义召回 **未实现**。

---

## T8 设定引用的版本失效

**机制**：`searchSettings` 是确定性的关键词检索：关键词命中算 2 分，正文子串命中算 1 分，同分按 id 排序。每条命中返回 `settingId + version + excerpt`。设定被 `setting.upsert` 修改后版本加 1，旧引用由 `citationStatus` 判为 `stale`；设定被删除则判为 `missing`。审计会把草稿里的失效引用报成 `stale_citation`（major）。

**代码位置**：`arc/citation.ts`（`citationStatus` L26、`searchSettings` L40）、`arc/audit.ts` truth 维度。

**边界**：没有 embedding 检索，也没有跨章节自动标记 “历史章节引用已失效”（**未实现**）。

---

## T9 Trace 与单章预算熔断

**机制**

- `ChapterTracer` 每章记录：模型调用次数、input/output/total token、工具调用（tool / tier / caller / 是否成功）、审计次数、修订次数、耗时和事件流。写入 `arc/traces/chapter-XXXX.json`。
- 续跑时加载已有 trace 继续累计，所以重试也计入成本。
- `budget.maxTokens` 是单章硬上限：超过后先记录，再抛 `ArcBudgetExceeded`。job 标为 `halted` 并停住；再次运行会报 `ARC_JOB_HALTED`，除非显式传 `resumeHalted`。
- 时钟可以注入，测试里耗时是确定的。

**代码位置**：`arc/trace.ts`（`ChapterTracer` L47、`ArcBudgetExceeded` L41）。

**测试**：`arc-chapter-job.test.ts` “records trace … and halts on budget”：3 次调用共 6000 token；预算 3000 时在 draft 阶段熔断。

**边界**：token 来自模型适配器上报。真实适配器把上游 `LLMResponse.usage` 的 promptTokens / completionTokens 映射成 input / output，草稿的正文和抽取两次调用会相加（mock 测试验证过累加和熔断）。套餐后端（claude CLI）实测：第 4 章合计 14128 token（大纲 1072/447，草稿 6599/6010，CLI JSON 里的 input 包含 cache_creation 和 cache_read）；API Key 后端的 token 数 XX（未测）；真实计价和金额预算 **未实现**。上游有 `llm/text-call-evidence.ts` 可以复用。

---

# 业务五问

## B1 一分钟介绍 Arc

> “Arc 是我基于开源写作 Agent InkOS（AGPL）做的魔改。长篇小说写到几十章，最大的问题是人设崩、伏笔忘、时间线乱，而且模型会偷偷改设定。我借 CRM 的治理方法做了一条闭环：
> - 事实只存在带版本的真相文件里；
> - 模型只能提案，作者确认后才落盘，落盘函数自己核验；
> - 章节走一个可续跑的状态机，四维确定性审计先拦一遍；
> - 人改过的章节不能被撤销覆盖；
> - 审计规则的调参要过回归不退化的晋级门。
>
> 现在用脚本化模型跑通了 3 章演示，13 个评测样例全过；另外用我自己的 Claude 套餐（本机 CLI 后端，不需要 API Key）实跑过 1 章真实模型，85 秒、约 1.4 万 token，审计通过后作者确认落盘；真实 Judge 跑出 5/13，暴露的伏笔截止语义正在校准。”

## B2 为什么是写作场景、为什么借 CRM 方法论

- 写作和 CRM 在结构上同构：
  - 客户事实 ↔ 故事事实；
  - 客户偏好 ↔ 作者文风；
  - 外发审批 ↔ 章节落盘确认；
  - 跨字段核验 ↔ 人设 / 伏笔 / 时间线核验。
- 写作场景的错误肉眼可见（角色知道了不该知道的事），断言好写、样例好造，适合把治理和评测做实。
- 映射全文：`docs/arc/ARCHITECTURE_MAPPING.md`。

## B3 你的贡献边界是什么（AGPL）

- 上游 InkOS 的多 Agent 管线、Studio、CLI、LLM provider、Skill 都不是我的。
- 我写的是：
  - `packages/core/src/arc/` 全部；
  - `packages/cli/src/commands/arc.ts`；
  - Studio 后端 `packages/studio/src/api/arc-routes.ts`；
  - 真实模型适配器 `packages/core/src/arc/llm-adapter.ts`（底层传输和配置是上游 InkOS 的）；
  - 对应测试；
  - 文档。
- Studio Liquid Glass 重塑和前端接真数据（`lib/arc-api.ts`、Dashboard）由 agy（另一个 AI 编码代理）在 `arc/ui-liquid-glass` 分支完成，再合并进来。
- LICENSE 原样保留，README 写明 fork 来源，修改同样以 AGPL-3.0-only 发布。

## B4 作者体验：Agent 会不会太烦人

- 只有 blocker/major 才挂起；文风问题是 minor，只提示不阻断。
- 模型先按审计意见自动修订，最多 `maxRevisions` 次，之后才交给作者，作者看到的是剩下的冲突。
- 作者可以逐条 override 后强行确认，系统只要求留痕。
- 作者实际打扰次数、确认耗时：XX（未测，需要真实模型和真实作者）。

## B5 完成度与技术边界怎么答

先说清已完成什么，再主动讲边界：

- 已完成：核心闭环和真实模型适配器（core 39 个 Arc 单测，适配器用 mock 的上游客户端）；Studio API（11 个 API 测试，含 run 端点、503、限流 429）；前端真数据接入；13/13 评测样例；3 章演示能在 Studio 里看到真数据；前端自动刷新（轮询）；Studio “写下一章” 的 Arc 关卡（新端点 + 旧端点 `mode:"arc"` 显式开启，默认走上游不变，5 个流程测试）；评测后端（6 个端点）和真实 LLM Judge（只用 mock 测过），RSI 应用后的配置会进入章节任务；服务端 SSE 变更事件（`arc:*`，`/api/v1/arc/events`）；评测面板前端；全仓 build / typecheck / test 通过（core 865、studio 356、cli 88），test:flows 通过。
- **未实现**：
  - API Key 后端的真实冒烟（套餐 CLI 后端已实测）；Judge 校准；
  - 按书目自动走 Arc 关卡（目前需显式 `mode:"arc"` 或调用新端点）；Agent 工具表 / CLI 批量写作接入；
  - 审计层语义 reviewer 接真实模型；Judge 校准（伏笔截止语义、把 claims 加进 Judge 输入）；API Key 后端真实冒烟；
  - 自动补丁生成；
  - 分布式锁。
- 真实模型只报实测：套餐后端 1 章（85.2s / 14128 token / 审计 pass）和 Judge 1 次（5/13）。API Key 后端的指标仍是 XX（未测）。

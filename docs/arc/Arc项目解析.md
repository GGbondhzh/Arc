# Arc 项目解析

> 结构参考《crm项目解析》（全栈视角 → Agent 架构视角 → 如何介绍），内容全部基于 `arc/core` 实际代码（阶段 N 收官：merge `709e8553` 之后）。
> 没有实现或没有测过的内容一律标注为 **未实现** 或 **XX（未测）**。

---

## 0. 一句话定位

Arc 是在开源项目 **InkOS**（Narcooo，AGPL-3.0-only）上魔改出来的长篇写作 Agent。它借用 AI Native CRM 的治理方法论，在写作场景里落地一条核心闭环：

**真相文件 → 章节提案 → 四维审计 → 作者确认落盘 → 评测回归**

铁律：**真相文件拥有事实，Agent 拥有推理，作者拥有最终决策。**

---

## 1. 与 InkOS / CRM 的关系，以及贡献边界

| 来源 | 角色 | 关系 |
|---|---|---|
| InkOS（上游） | 代码基座 | fork 自 `master@9a46f831`；Studio / CLI / TUI、多 Agent 管线、LLM provider、技能体系都是上游已有 |
| AI Native CRM | 方法论参考 | 只借鉴治理思路（事实真源、工具分级、HITL 提案、双层评测、RSI、预算熔断），不拷贝代码 |
| Arc（本次魔改） | 增量 | `packages/core/src/arc/` 核心闭环、CLI `arc` 子命令、Studio Liquid Glass 工作台重塑（agy 负责 UI） |

**许可证**：仓库根 `LICENSE` 原样保留 GNU AGPL v3。README 顶部写明 Arc 是 InkOS 的 fork，上游 README 原文完整保留在 “上游 InkOS 原始说明” 一节。Arc 的修改同样以 AGPL-3.0-only 发布。

**对外表述原则**：只把 “Arc 新增” 一栏写成自己的工作；“上游已有” 一栏必须说明来自 InkOS。

### 1.1 上游已有（InkOS，非本次贡献）

- 真相文件分级 `packages/core/src/interaction/truth-authority.ts`；运行态 `state/*`；落盘前真相校验 `pipeline/chapter-truth-validation.ts`
- 章节管线 `pipeline/runner.ts`（写草稿 → 审查 → 校验 → 落盘），连续性审计 `agents/continuity.ts`
- 动作风险三级 `harness/contracts.ts`（`read / recoverable-write / destructive-write`），授权判定在 `harness/runtime.ts` 的 `isActionAuthorized`
- 快照 / 回滚 `state/manager.ts`（`snapshotState / restoreState / rollbackToChapter`）
- 记忆检索 `utils/memory-retrieval.ts`（SQLite FTS5 BM25），素材检索 `materials/retrieve.ts`
- 轨迹 `llm/agent-trajectory.ts`，token 用量归一化 `llm/text-call-evidence.ts`
- Studio（Hono + Vite/React）、CLI（commander）、TUI（ink）、约 20 个内置 Skill

### 1.2 本次魔改（Arc 新增）

| 能力 | 文件 |
|---|---|
| 带版本的故事真相文件 + 落盘守卫 | `packages/core/src/arc/truth.ts` |
| 作者偏好 / 文风记忆（独立命名空间） | `arc/author-memory.ts` |
| 设定引用带版本、失效判定 | `arc/citation.ts` |
| 工具三级：只读 / 提案 / 确认落盘 | `arc/tools.ts` |
| HITL 提案状态机 + 快照 + 人工已改阻断撤销 | `arc/proposal.ts` |
| 章节长任务状态机（持久化、可续跑） | `arc/chapter-job.ts` |
| 四维确定性审计 + 可注入 reviewer | `arc/audit.ts` |
| Trace + 单章预算熔断 | `arc/trace.ts` |
| 模型端口 + 脚本化 fake 模型 | `arc/model.ts` |
| 套餐模型后端：本机 `claude` CLI 无头子进程（不需要 API Key） | `arc/cli-adapter.ts` |
| 真实模型适配器（复用上游 `llm/provider.ts` 的 createLLMClient / chatCompletion 和 inkos.json / secrets 配置；正文与结构化抽取两步，zod 校验；错误映射与脱敏） | `arc/llm-adapter.ts` |
| 评测集 / Judge 接口 / 回归集 / RSI 晋级门 | `arc/eval/cases.ts`、`arc/eval/consistency.ts`、`arc/eval/rsi.ts` |
| 真实 LLM Judge（基于模型适配器，只用 mock 测过）+ 评测历史 / RSI 状态持久化 | `arc/eval/llm-judge.ts`、`arc/eval/store.ts` |
| 评测与 RSI 的 Studio 端点（6 个） | `packages/studio/src/api/arc-eval-routes.ts` |
| 3 章演示 | `arc/demo.ts`；CLI 入口 `packages/cli/src/commands/arc.ts` |
| Arc Studio API（见 §4.1） | `packages/studio/src/api/arc-routes.ts`（在 `server.ts` 注册）；core 只读投影 `arc/inspect.ts` |
| Studio 工作台 Liquid Glass 重塑，接入真数据（agy） | `packages/studio/src/pages/Dashboard.tsx`、`components/workbench/ArcWorkbenchData.ts`、`lib/arc-api.ts`、`components/AboutArcDialog.tsx`、`index.css` |

规模：`arc/` 约 2k 行 TS（含 index）。Arc 相关测试：core 6 个文件 46 个用例（含 Judge 与评测存储 7 个）（含适配器 9 个，用 mock 的上游客户端），Studio API 11 个用例（`packages/studio/src/__tests__/arc-api.test.ts`）+ 写章关卡流程测试 5 个（`arc-write-gate.flow.test.ts`）+ 评测 API 5 个（`arc-eval-api.test.ts`）+ 事件 2 个（`arc-events.test.ts`），前端 API 客户端 9 个用例（`packages/studio/src/lib/arc-api.test.ts`）+ 自动刷新 8 个用例（`packages/studio/src/lib/arc-polling.test.ts`），前端两项由 agy 编写。

---

## 2. 架构图

```mermaid
flowchart TB
  subgraph Product["产品层（上游 InkOS + Arc UI 重塑）"]
    Studio["Studio 工作台<br/>Dashboard.tsx（Liquid Glass）"]
    CLI["CLI<br/>inkos arc demo / eval"]
  end

  subgraph ArcCore["Arc 核心闭环 packages/core/src/arc"]
    Job["chapter-job.ts<br/>长任务状态机"]
    Tools["tools.ts<br/>read / propose / commit"]
    Proposal["proposal.ts<br/>提案状态机 + 快照"]
    Audit["audit.ts<br/>人设 / 伏笔 / 时间线 / 文风"]
    Truth[("truth.ts<br/>story_truth.json<br/>实体 version + revision")]
    Memory[("author-memory.ts<br/>arc-author/preferences.json")]
    Cite["citation.ts<br/>settingId + version"]
    Trace["trace.ts<br/>token / 工具 / 耗时 / 预算"]
    Model["model.ts / llm-adapter.ts<br/>ArcModel 端口<br/>ScriptedArcModel 或 上游 LLM 适配器"]
    Eval["eval/<br/>13 例 + Judge + 回归集 + RSI 晋级门"]
  end

  Upstream["上游 InkOS 管线 runner.ts<br/>（未改动；Studio 入口按 mode:"arc" 分流到 Arc）"]

  CLI --> Job
  Studio -->|/api/v1/books/:id/arc/*<br/>arc-routes.ts| Proposal
  Studio --> Truth
  Job --> Model
  Job --> Tools
  Tools --> Proposal
  Tools --> Cite
  Job --> Audit
  Audit --> Truth
  Audit --> Memory
  Proposal -->|persistTruth 核验已确认提案| Truth
  Job --> Trace
  Eval --> Audit
  Upstream -.-x Job
```

---

## 3. 端到端链路（单章）

```mermaid
sequenceDiagram
  participant M as 模型（ArcModel）
  participant J as chapter-job
  participant T as tools（分级）
  participant P as ProposalStore
  participant A as audit
  participant U as 作者
  participant F as 真相文件 / 章节文件

  J->>T: search_settings（read，带 version 的引用）
  J->>M: outline → draft
  M-->>J: ChapterDraft（正文 + ops + claims + citations）
  J->>T: propose_chapter（propose，status=draft，不落盘）
  J->>A: runAudit（确定性断言 → reviewer）
  alt 有 blocker/major 且修订次数 < 上限
    J->>M: revise(issues)
    J->>T: revise_proposal → 重新审计
  end
  J->>P: submitToAuthor（awaiting_author，job 停在 await_author）
  U->>P: authorDecide confirm / reject（有冲突必须逐条 override）
  J->>P: commit：快照 → persistTruth（从磁盘核验 confirmed）→ 写章节
  J->>F: state_update（arc/state/chapters.json）
  U->>P: revert（章节 hash 不一致 → ARC_HUMAN_EDITED 阻断）
```

每一步都会写 `arc/jobs/chapter-XXXX.json` 和 `arc/traces/chapter-XXXX.json`，中断后从持久化的阶段续跑。

---

## 4. 模块源码位置速查

| 主题 | 位置 |
|---|---|
| 真相文件 schema / ops | `arc/truth.ts`：`StoryTruthSchema`、`TruthOpSchema`、`applyTruthOps`（L129） |
| 落盘守卫 | `arc/truth.ts`：`persistTruth`（L189） |
| 提案状态迁移表 | `arc/proposal.ts`：`TRANSITIONS`（L22）、`authorDecide`（L125）、`commit`（L143）、`revert`（L170） |
| 工具分级 | `arc/tools.ts`：`tierForAction`（L21）、`invokeArcTool`（L74） |
| 长任务 | `arc/chapter-job.ts`：`runChapterJob`（L63）、`decideChapter`（L190） |
| 审计 | `arc/audit.ts`：`auditDraftDeterministic`（L203）、`runAudit`（L214） |
| 记忆分离 | `arc/author-memory.ts`：`AuthorMemory`（L30）、`styleRulesFrom`（L78） |
| 引用失效 | `arc/citation.ts`：`citationStatus`（L26）、`searchSettings`（L40） |
| Trace / 预算 | `arc/trace.ts`：`ChapterTracer`（L47）、`ArcBudgetExceeded`（L41） |
| 评测 / RSI | `arc/eval/consistency.ts`：`runConsistencyEval`（L45）；`arc/eval/rsi.ts`：`EDITABLE`（L33）、`evaluatePatch`（L68） |
| 磁盘布局 | `arc/paths.ts` |
| 测试 | `packages/core/src/__tests__/arc-{truth,proposal,eval,chapter-job}.test.ts`、`packages/studio/src/__tests__/arc-api.test.ts` |

### 4.1 Studio API 端点（`/api/v1/books/:id/arc/` 下）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `truth` | 结构化真相文件 + hash + 计数 |
| GET | `pipeline` | 各章 job 阶段、提案状态、审计摘要、trace 摘要 |
| GET | `chapters/:n/trace` | 单章完整 trace |
| POST | `chapters/write-next` | “写下一章” 走 Arc 关卡：章号 = 已落盘章 + 1，跑到等作者为止；默认异步 202（发 write:start / complete / error 事件，带 mode:"arc"），`?sync=true` 同步返回；同一本书运行中再触发返回 409 `ARC_JOB_RUNNING` |
| POST | `chapters/:n/run` | 用项目已配置的模型开始 / 继续下一章 job，跑到等作者为止（没有配置模型返回 503；只能从下一章开始，否则 409） |
| POST | `chapters/:n/resume` | 熔断后续跑（同样使用项目已配置的模型，没有则 503） |
| GET | `audits` | 各章最新审计 |
| GET | `proposals`、`proposals/:pid` | 提案列表 / 详情（含 diff 预览、能否撤销） |
| POST | `proposals/:pid/approve` | 以 author 身份确认，走 core 落盘路径 |
| POST | `proposals/:pid/reject` | 拒绝 |
| POST | `proposals/:pid/undo` | 快照撤销；人工改过返回 409 |

契约与实现差异见 `docs/arc/STUDIO_API_CONTRACT.md` §5。

---

## 5. 演示与验收命令

环境：Node v26.14.0，`npx -y pnpm@9`（9.15.9）。上游官方支持 Node 22，Node 26 下实测通过，但不是官方支持版本。

```bash
cd ~/Arc
npx -y pnpm@9 install --frozen-lockfile
npx -y pnpm@9 build
npx -y pnpm@9 typecheck
npx -y pnpm@9 test
npx -y pnpm@9 arc:eval     # 13 例一致性评测
npx -y pnpm@9 arc:demo     # 3 章闭环演示，脚本化 fake 模型，不需要 API Key

# 在 Studio 里看演示真数据（演示目录本身就是 Studio 项目根，书 id 为 ember-sect）
node packages/cli/dist/index.js arc demo --dir arc-demo-output/live
INKOS_STUDIO_PORT=4580 node packages/studio/dist/api/index.js "$PWD/arc-demo-output/live"
```

阶段 E 合并后实测（2026-12-16）：

- build / typecheck / test 退出码均为 0
- test（阶段 P）：core 151 文件 / 871 用例，studio 56 / 360，cli 24 / 88；arc:eval 13/13；arc:demo 3 章通过
- arc:eval：13/13
- arc:demo：
  - 第 1–3 章落盘
  - 审计拦截 1 次（knowledge_leak，修订后通过）
  - 第 2 章撤销成功（revision 2→1）后重跑
  - 第 3 章人工改过后撤销被阻断（ARC_HUMAN_EDITED）
  - 最终 revision 3
  - token（fake 模型上报）：6000 / 8000 / 4000（第 2 章是撤销前后两次运行的累计）
- 证据样例：`docs/arc/demo-evidence-sample.jsonl`
- UI 截图：`docs/arc/screenshots/`
  - `arc-final.png` / `arc-final-eval.png`（阶段 N）：演示目录作为 Studio 项目根时的工作台真数据，以及评测面板真数据（2 次评测运行，13/13）
  - `arc-e-live.png`：Studio 连演示目录的真数据（管线 3 章落盘、真相 r3）
  - `arc-d-*.png`：agy 截的空状态和错误提示，其中契约图是 `page.route` 模拟的响应
  - 其余 4 张是阶段 A–C 的示例数据界面
- 截图里审计栏显示 “当前无待处理审计冲突”，是因为第 1 章的拦截已经被修订解决；书目旁的章节数 (0) 读的是上游 InkOS 章节索引，Arc 章节不在里面。

---

## 6. 未完成（如实）

- **真实模型：两种后端**
  - **API Key 后端**（`arc/llm-adapter.ts`，复用上游 provider + inkos.json / secrets）：只用 mock 测过，**没有用真实密钥冒烟**。
  - **套餐后端**（阶段 P，`arc/cli-adapter.ts`）：以子进程调用本机已登录的 `claude` CLI 无头模式，不需要 API Key。已用用户的套餐额度做过真实冒烟（实测记录：`docs/arc/SMOKE_CLAUDE_CLI.md`）：在一次性副本上用真实模型跑第 4 章，耗时 85.2s，token 合计 14128（大纲 1072/447，草稿 6599/6010），一次抽取就拿到 10 个 ops，审计 pass，停在等作者；确认前没有任何落盘，在副本里确认后 revision 3→4。这只是 1 次样本，成本、稳定性、拦截率还需要更多运行。
  - 启用套餐后端：在项目里写 `.inkos/arc-model.json`：`{"backend":"claude-cli","model":"opus","effort":"medium"}`（或设环境变量 `ARC_MODEL_BACKEND=claude-cli`），前提是本机终端里 `claude` 已登录。Studio 的 run / write-next / resume 和 `inkos arc chapter <n> --real-model --backend claude-cli` 都会走它。
  - 和 API Key 方式的区别：不需要也不读取密钥，消耗的是本机 Claude 账号的套餐额度；CLI 不支持 temperature（抽取的 temperature 0 不生效）；会占用本机 CLI 并受套餐限流（映射为 `ARC_MODEL_RATE_LIMITED`）；Studio 服务必须由已登录 CLI 的同一个系统用户启动（适配器会剥离父 agent 会话的环境变量，实测剥离后依然可用）。
- **接入上游管线（阶段 J，方案 A）**：没有改 `pipeline/runner.ts`，而是在 Studio 入口分流。新端点 `POST .../arc/chapters/write-next`；旧的 `POST /api/v1/books/:id/write-next` 只有在请求体显式带 `mode:"arc"` 时才走 Arc 关卡。不带 mode 时完全走上游原路径，默认行为不变（流程测试已证明）。没有做的：按书目自动分流（计划里写的 “真相文件存在即分流”，为了不改变已有按钮的默认语义，改成显式开启）、Agent 工具表接入、CLI / 守护进程的批量写作仍走上游。前端 “写下一章” 按钮是否带 `mode:"arc"` 由 agy 在前端接。
- **Studio API 已接**（阶段 D/E）：工作台的管线、真相、审计、提案读的是真数据，确认 / 拒绝 / 撤销调用真实端点。前端已加自动刷新（agy，`lib/arc-polling.ts`：轮询，页面不可见时暂停，刷新时不闪烁）。阶段 N 加了服务端 SSE：复用 Studio 现有的事件总线，推送 `arc:job / proposal / truth / eval / rsi` 等变更事件，并新增只推 Arc 事件的 `GET /api/v1/arc/events?bookId=`（契约 §5.4）。事件只是 “有变化” 的通知，断线期间的事件不补发，前端轮询兜底。没有配置模型时 run / resume / write-next 返回 503。评测面板（agy，`pages/ArcEvalPage.tsx`）已经接上评测端点。
- **claims 抽取**：适配器实现了 “正文 → JSON 抽取 → zod 校验 → 1 次修复重试”，两次都失败就报 blocker `extraction_failed`，不会自动落盘。真实冒烟只有 1 个样本：一次就抽取成功（10 个 ops、1 条 reveal、4 条 itemUse）。抽取质量的统计值是 XX（样本不足）。文本断言仍只覆盖 “行首角色说出秘密关键词” 一种模式。真实运行还暴露一个小问题：中文数字章号（“第四章”）没有从标题里去掉。
- **审计层的 LLM reviewer**：评测层的 LLM Judge 已做（阶段 L），但章节审计里的语义 reviewer（`SemanticReviewer`）还没接真实模型。
- **评审与 RSI**：真实 LLM Judge 已在套餐后端跑过 13 例：**5/13 通过**，0 次 Judge 出错，87.8s，token 12770/3820。否决主要来自伏笔截止章的语义分歧（以及 Judge 看不到 claims），需要校准，**不改样例迁就结果**。RSI 有晋级门、决策持久化和 “晋级 + 作者显式应用” 两道关，没有自动生成补丁，也没有配置回滚。
- **环境**：Node 22 / pnpm 9 正式安装，待用户决定。

---

## 7. 如何向他人介绍（30 秒版）

> “Arc 是我在开源写作 Agent InkOS 上做的魔改，许可证是 AGPL，上游的管线、Studio 和多 Agent 都是原作者的。我做的是把 CRM 里的治理方法搬到写作场景：
> - 故事事实只存在带版本的真相文件里；
> - 模型只能读和提案，落盘函数自己去磁盘核验作者已经确认；
> - 章节走一个可续跑的状态机，四维审计先跑确定性断言；
> - 人改过的章节不允许被撤销覆盖；
> - 审计规则的调参要过回归不退化的晋级门。
>
> 目前用脚本化模型把 3 章闭环跑通，13 个评测样例全过；也用我自己的 Claude 套餐（本机 CLI 后端）实跑过 1 章真实模型，85 秒、约 1.4 万 token，审计通过后由作者确认落盘。真实 Judge 跑出 5/13，暴露了伏笔截止语义要校准。”

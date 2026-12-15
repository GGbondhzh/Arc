# Arc 学习与演示讲法

> **状态与事实边界声明**：
> - 本文档基于仓库截至阶段 L 的真实代码与进度撰写（具体状态以 `docs/arc/PROGRESS.md` 与 `docs/arc/UI_PROGRESS.md` 最新记录为准；评测后端路由与真实 LLM Judge 正在收尾合流中）。
> - **诚实原则**：真实模型适配器（`llm-adapter.ts`）与真实 LLM Judge（`llm-judge.ts`）已完成实现与 Mock 单元测试，但**尚未用真实 API Key 跑过线上冒烟**。对外演示或面试时，绝不编造真实大模型跑分、线上生成质量或未实测数字。

---

## 一、项目讲法（1 分钟版 & 3 分钟版）

### 1.1 1 分钟电梯版（约 220 字，适合开场或快速介绍）

> **Arc** 是我基于开源长篇写作 Agent 项目 InkOS（保留 AGPL-3.0 协议与上游署名）二次开发的**可控长篇叙事工作台**。
>
> 长篇 AI 写作最大的痛点不是“写不出文采”，而是**越写越漂移**：角色提前说出没学过的秘密、凭空掏出没获得过的道具、时间线倒退、伏笔忘回收，而且 Agent 经常擅自改写设定文件，把作者手动改过的正文直接覆盖掉。
>
> Arc 把业务规则收口成三条硬铁律：**真相文件拥有事实、Agent 拥有推理、作者拥有最终决策**。我们把单章写作重塑为带人类确认关卡的提案状态机：模型只能提交提案，不能直接写正文和真相文件；提案先过确定性四维审计，冲突时自动修订或挂起转作者裁决；作者确认后才原子落盘并拍快照，落盘后支持一键撤销——但如果作者事后手工改过正文，系统通过 SHA-256 哈希比对会主动阻断撤销（`ARC_HUMAN_EDITED`），保护人工编辑。
>
> 目前整套核心闭环、13 条一致性确定性评测与 RSI 零回归晋级门、Studio API 以及遵循 Apple HIG Liquid Glass 的作者工作台均已落地并通过自动化测试（真实模型适配器已完成 mock 验证，暂未用真实 API Key 做线上冒烟）。

### 1.2 3 分钟深度版（适合技术面 / 项目深挖）

1. **问题与贡献边界（30 秒）**
   - 上游 InkOS（AGPL-3.0）已有完整的多服务商 LLM 传输层、基础多书管理和 Studio 脚手架；Arc 完整保留许可证与上游署名，**新增的是整套「受控状态机 + 确定性审计 + 评测与 RSI + 作者工作台 UI」**。
2. **核心架构三大护城河（90 秒）**
   - **唯一真相源 + 权限分级**：结构化 `story_truth.json`（角色/设定/秘密/伏笔/时间线，实体级版本号 + 全局 `revision`）只能经 `persistTruth()` 写入，且写入前会从磁盘重读提案确认态（`confirmed`）和版本基线（`baseRevision`），从代码层杜绝模型绕过作者落盘。
   - **确定性审计先行 + 提案状态机**：章节提案走 `draft → audited → awaiting_author → confirmed → committed → reverted`。先跑确定性四维断言（人设认知/持有物、伏笔到期、时间线单调性、文风规则 + 过期设定引用），任何 `blocker`/`major` 冲突都会拦截修订或挂起由作者显式豁免（`overrideIssueCodes`）。
   - **长任务断点续跑 + 预算硬熔断**：`ChapterJob` 每步落盘状态，`ChapterTracer` 累计 token；超预算立即抛 `ARC_BUDGET_EXCEEDED` 将任务置为 `halted`，必须由作者显式提高预算续跑，既防失控烧钱也不丢前置进度。
3. **评测与 RSI 最小闭环（30 秒）**
   - 构建 13 条一致性用例集（含防误报正向样例）+ 失败自动沉淀的回归集；RSI 补丁仅允许调整 7 个白名单参数（断言代码、真相 Schema、落盘路径永久锁定），只有满足 `evalSet ∪ regressionSet` 零回归且通过数不降才允许晋级。
4. **前端工作台与诚实边界（30 秒）**
   - Studio 主界面围绕作者工作流重排，将真相文件、6 阶段管线、审计结果、确认提案提为一等公民；遵循 Apple HIG Liquid Glass 原则（玻璃只用于浮动导航/顶栏，内容层用实体高对比表面，带无障碍降级）并支持可见性感知的 5s 无闪烁自动刷新。
   - 明确说明当前边界：Demo、13/13 评测与 Studio 全链路均由脚本化/Mock 模型实测通过，真实 LLM 适配器与 LLM Judge 已完成代码与 mock 单测，待配置真实密钥后进行真模型冒烟。

---

## 二、端到端演示脚本（6 步可复现）

> 前置准备：在 `~/Arc` 根目录已执行 `pnpm build`（确保 `core`、`cli`、`studio` 的 `dist` 为最新）。

| 步骤 | 演示命令 / 操作 | 预期输出与核心看点 | 现场解说要点 |
|---|---|---|---|
| **1. 跑 3 章脚本化核心闭环 Demo** | `node packages/cli/dist/index.js arc demo --dir /tmp/arc-demo-live` | 依次跑通 3 章：<br>• 出现审计拦截（如知识泄漏/凭空道具）并自动修订<br>• 作者确认后原子落盘，`truth revision` 递增<br>• 演示一次正常撤销成功<br>• 模拟人工修改第 3 章后触发 `ARC_HUMAN_EDITED` 阻断撤销 | 「整个 Demo 零 API Key 可复现，直接证明：确认前绝不落盘、审计先拦再改、人工改过的内容绝不被自动回滚覆盖。」 |
| **2. 检视磁盘真相与证据日志** | `cat /tmp/arc-demo-live/works/ember-sect/source/arc/truth/story_truth.json`<br>`tail -n 10 /tmp/arc-demo-live/demo-evidence.jsonl` | 可见带 `revision` 和实体 `version` 的结构化真相、`snapshots/` 快照，以及带 `revert_blocked` 和 `trace` token 的 JSONL 证据流 | 「真相文件是可审计的单一事实源，每次提交前自动快照，每章 token 与阶段耗时都有完整 trace。」 |
| **3. 跑一致性评测（13/13）** | `pnpm arc:eval`（等价于 `node packages/cli/dist/index.js arc eval --fake-judge`） | 13 条用例全部 `PASS`（`13/13`），覆盖正向不误报 + 知识泄漏/凭空道具/时间线倒退/伏笔遗忘/禁用词/过期引用/非法操作 | 「强调诚实：这里的 `--fake-judge` 是确定性替身校验，不是真实 LLM；核心防线先靠确定性断言守住底线。」 |
| **4. 启动 Studio 看工作台真数据** | `INKOS_PROJECT_ROOT=/tmp/arc-demo-live INKOS_STUDIO_PORT=4580 node packages/studio/dist/api/index.js`<br>浏览器打开 `http://127.0.0.1:4580/#/`（书目 `ember-sect`） | • 顶部显示 `Arc 真数据 · rN` 与 `Arc N 章`<br>• 6 阶段管线、5 类结构化真相（角色/设定/秘密/伏笔/时间线）、审计区显示「冲突已修订通过」、提案卡片带 diff<br>• 点击已人工修改章节的「撤销」，顶部弹出 `409 ARC_HUMAN_EDITED` 告警条（含 expected/actual hash） | 「主界面不是换皮，而是按作者决策工作流重构；Liquid Glass 只用在浮动侧边栏和顶栏，内容卡片全实体保可读，深浅色和窄屏均适配。」 |
| **5. 演示「用 Arc 写下一章」无密钥降级** | 在工作台点击主按钮 **「用 Arc 写下一章（提案确认）」**（不配置任何 API Key） | 后端返回 `503 ARC_MODEL_UNAVAILABLE`，顶部告警条提示配置模型并直接给出「前往模型配置」跳转按钮；旁边的「直接写下一章（上游）」独立保留互不干扰 | 「未配置密钥时诚实报 503 并引导配置，绝不静默失败或退回假数据。」 |
| **6. 展示评测 / RSI 面板** | 点击侧边栏「评测与 RSI」（`#/arc-eval`） | 展示评测触发器、Judge 状态显式标注（LLM 语义 Judge 置灰标注「未实现」）、回归集守卫列表、RSI 7 字段白名单调优与锁定红线说明 | 「评测与调优独立成页，不打扰写作主工作台；任何 RSI 补丁必须零回归且经作者确认才生效。」 |

> 演示结束后记得 `Ctrl+C` 关闭 Studio 进程，避免占用 4580 端口。

---

## 三、面试追问自检清单（技术九问 × 业务五问）

### 3.1 技术九问（T1–T9）代码定位速查

| 编号 | 面试追问 | 核心回答要点 | 对应源码位置 |
|---|---|---|---|
| **T1** | 真相文件为什么是唯一事实源？如何防越权写入？ | `StoryTruthSchema` 强约束 5 类实体+版本号；`persistTruth()` 是种子初始化后**唯一**写入口，每次写前从磁盘重读提案校验 `status === "confirmed"`、`baseRevision === current.revision` 和 `truthHash` | `packages/core/src/arc/truth.ts` (`StoryTruthSchema`, `applyTruthOps`, `persistTruth`) |
| **T2** | 工具三级权限如何确保模型无法绕过作者确认？ | 工具分 `read` / `propose` / `commit` 三级；`invokeArcTool` 对 `caller === "model"` 拒绝任何 `commit` 级调用；`authorDecide` 与 `revert` 强制校验 `actor === "author"`，Studio API 在服务端硬编码 `actor: "author"` | `packages/core/src/arc/tools.ts` (`invokeArcTool`)<br>`packages/core/src/arc/proposal.ts` (`authorDecide`, `revert`)<br>`packages/studio/src/api/arc-routes.ts` |
| **T3** | HITL 提案状态机怎么流转？遇到阻断审计怎么处理？ | `draft → audited → awaiting_author → confirmed → committed → reverted`（落盘前任意态可 `rejected`）；存在 `blocker`/`major` 问题时确认必须逐项传入 `overrideIssueCodes`，否则抛 `ARC_UNRESOLVED_CONFLICTS`（422） | `packages/core/src/arc/proposal.ts` (`TRANSITIONS`, `canTransition`, `authorDecide`, `commit`) |
| **T4** | 快照撤销怎么防误删作者人工修改？ | `commit()` 前保存 `Snapshot { truth, previousChapterText }` 并记录 `chapterHash = sha256(chapterBody)`；`revert()` 时重算磁盘章节 SHA-256，不一致立即抛 `ARC_HUMAN_EDITED`（409），且非最新提交抛 `ARC_REVERT_NOT_LATEST` | `packages/core/src/arc/proposal.ts` (`commit`, `revert`)<br>`packages/core/src/arc/truth.ts` (`persistTruth` revert 分支)<br>`packages/studio/src/lib/arc-api.ts` (`formatArcErrorForAuthor`) |
| **T5** | 长任务中途崩溃/中止怎么断点续跑？ | `runChapterJob` 在每个阶段切换（`outline → draft → audit ⇄ revise → await_author → persist → state_update → done`）后原子落盘 `ChapterJob` JSON；重入时从持久化阶段恢复，已审计提案幂等复用报告，绝不自动跳过 `await_author` | `packages/core/src/arc/chapter-job.ts` (`runChapterJob`, `loadChapterJob`, `continueAfterAuthorDecision`) |
| **T6** | 四维审计为什么确定性断言先行，LLM 审阅放后面？ | 确定性断言（人设认知/道具、伏笔到期、时间线单调、文风规则、真相操作/过期引用）零幻觉、可复现、100% 拦截；可选 `SemanticReviewer` 并行补充且通过 `Promise.allSettled` 隔离失败，只能追加不能抹除确定性拦截 | `packages/core/src/arc/audit.ts` (`auditDraftDeterministic`, `runAudit`, `blockingIssues`) |
| **T7** | 作者偏好记忆为什么必须和故事事实分离？ | 故事事实（`books/<id>/arc/truth/story_truth.json`）属于单本书的客观设定，作者偏好（`<projectRoot>/arc-author/preferences.json`，如禁用词/句长）跨书生效，物理分目录避免互相污染 | `packages/core/src/arc/paths.ts` (`arcPaths`)<br>`packages/core/src/arc/author-memory.ts` (`AuthorMemory`) |
| **T8** | 设定改了之后，依赖旧设定的草稿怎么发现？ | `SettingCitation` 绑定 `{ settingId, version, excerpt }`；设定更新会递增 `setting.version`，审计阶段 `staleCitations()` 对比版本号立刻报 `major` 级 `stale_citation` | `packages/core/src/arc/citation.ts` (`citeSetting`, `citationStatus`, `staleCitations`)<br>`packages/core/src/arc/audit.ts` (`auditTruthOps`) |
| **T9** | Trace 与单章预算熔断怎么落地？前端怎么感知？ | `ChapterTracer` 持久化每次模型/工具调用与累计 token；超过 `ChapterBudget.maxTokens` 抛 `ArcBudgetExceeded` 将 job 置为 `halted`；必须带 `resumeHalted: true` 调 `/resume` 续跑；UI 5s 轮询自动展示熔断卡片与续跑按钮 | `packages/core/src/arc/trace.ts` (`ChapterTracer`, `ArcBudgetExceeded`)<br>`packages/studio/src/lib/arc-polling.ts`<br>`packages/studio/src/pages/Dashboard.tsx` |

### 3.2 业务五问（B1–B5）自检速查

| 编号 | 面试追问 | 核心回答要点 | 对应文档 / 代码 |
|---|---|---|---|
| **B1** | 1 分钟讲清楚 Arc 解决什么问题？ | 解决长篇 AI 写作「设定漂移 + 擅自覆写」两大信任危机，用「真相唯一源 + 确定性审计 + 作者确认/撤销保护」建立人机协作契约 | 本文 §1.1<br>`docs/arc/Arc项目解析.md` |
| **B2** | 为什么选长篇写作场景？为什么借鉴企业级 CRM/状态机方法论？ | 长篇写作本质是**长周期强一致性状态维护**（角色认知、物品归属、伏笔账本、时间线），与 CRM/账务系统的「唯一事实源 + 审计日志 + 审批流 + 幂等回滚」高度同构 | `docs/arc/ARCHITECTURE_MAPPING.md`<br>`docs/arc/Arc架构与面试深度QA指南.md` §B2 |
| **B3** | 你的贡献边界是什么？如何遵守 AGPL-3.0？ | 明确区分上游 InkOS（LLM 传输、基础多书管理、原有聊天脚手架）与 Arc 新增（`core/src/arc/`、Studio Arc API、作者工作台 UI、评测与 RSI）；保留 `LICENSE`、`repository` 与 UI 底部/关于弹窗上游署名 | `LICENSE`、`packages/studio/src/components/AboutArcDialog.tsx`<br>`docs/arc/Arc项目解析.md` §1 |
| **B4** | 每章都要作者确认，Agent 会不会太烦人？ | 只有落盘和存在 `blocker`/`major` 冲突时才打断作者；普通冲突先由 Agent 在 `audit ⇄ revise` 内部自动修订（默认最多 2 轮），确认页直接给出 `truthDiffPreview` 差异对比，降低作者审阅成本 | `packages/core/src/arc/chapter-job.ts` (`maxRevisions`)<br>`packages/studio/src/pages/Dashboard.tsx` |
| **B5** | 当前完成度与技术边界怎么如实回答？ | 已交付：核心状态机/审计/提案/撤销/预算熔断、13/13 一致性评测与 RSI 门、Studio API、Liquid Glass 工作台与自动刷新、评测/RSI 面板；**如实说明**：真实 LLM 适配器与 LLM Judge 已完成 mock 单测，尚未用真实 API Key 线上冒烟，大样本人工校准也属下一阶段 | `docs/arc/PROGRESS.md`<br>`docs/arc/UI_PROGRESS.md`<br>`docs/arc/MODEL_ADAPTER_PLAN.md` |

---

## 四、一周学习与复盘顺序（Day 1 ~ Day 7）

| 天数 | 必读文档 & 源码 | 必跑命令 | 当日产出 / 自检标准 |
|---|---|---|---|
| **Day 1：全局视角与跑通演示** | 读 `docs/arc/Arc项目解析.md` + `docs/arc/ARCHITECTURE_MAPPING.md` | `pnpm build`<br>`pnpm arc:demo`<br>`pnpm arc:eval` | 能用 1 分钟讲清 Arc 解决什么问题、与 InkOS 的贡献边界，并看懂 `demo-evidence.jsonl` 每条事件 |
| **Day 2：真相与状态机底座** | 精读 `core/src/arc/{truth,proposal,tools,paths}.ts` | `pnpm arc:test` | 手画一张提案 7 态流转图，能口述 `persistTruth()` 为什么能防模型越权落盘、`ARC_HUMAN_EDITED` 如何防覆盖人工编辑 |
| **Day 3：长任务、审计与预算熔断** | 精读 `core/src/arc/{chapter-job,audit,citation,trace,author-memory}.ts` | 改一条 `arc-core.test.ts` 的预算阈值，亲眼看 `halted` 触发后再改回 | 能讲清确定性 4 维审计如何工作、断点续跑为何不重做已完成阶段、设定引用版本如何失效 |
| **Day 4：评测体系与 RSI 晋级门** | 读 `docs/arc/Arc评测体系与RSI QA.md` + `core/src/arc/eval/{cases,consistency,rsi,store,llm-judge}.ts` | `pnpm arc:eval --json` | 能说出 13 条用例覆盖的故障类型、7 个白名单字段 vs 3 个锁定红线，以及为什么不能用 `fakeJudge` 冒充 LLM Judge |
| **Day 5：前后端契约与 Studio UI** | 读 `docs/arc/STUDIO_API_CONTRACT.md` + `studio/src/api/arc-routes.ts` + `studio/src/lib/{arc-api,arc-polling,arc-eval-api}.ts` + `Dashboard.tsx` | 启动 Studio 连接 `/tmp/arc-demo-live` 亲自点一遍确认/撤销/自动刷新/`#/arc-eval` | 能讲清 Apple HIG Liquid Glass 分层规范、前端如何处理 `409`/`422`/`503` 错误以及无闪烁轮询机制 |
| **Day 6：模型适配器与上游接入设计** | 读 `docs/arc/MODEL_ADAPTER_PLAN.md` + `docs/arc/RUNNER_INTEGRATION_PLAN.md` + `core/src/arc/llm-adapter.ts` | `pnpm --filter @actalk/inkos-core exec vitest run src/__tests__/arc-llm-adapter.test.ts` | 能讲清「正文 + 抽取两步法」为何比单次大 JSON 更稳、密钥脱敏红线、以及为什么选择 Studio 分流而非直接改老 `runner.ts` |
| **Day 7：模拟面试与演示彩排** | 读 `docs/arc/Arc架构与面试深度QA指南.md` + 本文 §1–§3 | 从头到尾计时演练 1 分钟讲法 + 3 分钟讲法 + 6 步实机演示 | 脱离笔记能流畅回答 T1–T9 与 B1–B5，且每题都能准确报出对应文件名与核心函数 |

---

## 校对注（阶段 N，Claude，按最终代码核对）
- **T6 “100% 拦截”**：只在内置的 13 个一致性样例上实测过（13/13）。对真实模型写出的草稿，拦截率是 XX（未测），面试时请说 “在评测集上全部拦截”，不要说 “100% 拦截”。
- **演示第 6 步 “LLM 语义 Judge（未实现）”**：后端在阶段 L 已实现（`arc/eval/llm-judge.ts`，`judgeMode: "llm"`），没有配置模型时返回 503 `ARC_MODEL_UNAVAILABLE`，只用 mock 测过。面板上的置灰文案是前端待更新项。
- **服务端 SSE**：阶段 N 已加（`arc:*` 事件 + `GET /api/v1/arc/events?bookId=`，契约 §5.4）。前端仍保留轮询兜底。
- **最终实测数字**（阶段 N）：test：core 865，studio 356，cli 88；test:flows：core 193，studio 20，cli 11；arc:eval 13/13；arc:demo 3 章通过。

# Arc 重写计划：保留内置 Skill，按原逻辑链重做长篇核心

> 日期：2026-12-16。只是计划，没有写任何新代码。
> 盘点基线：上游 InkOS `9a46f831`，Arc `arc/core@e6618e49`。事实来自读源码，附文件位置；标 **（估算）** 的是估计，标 **（待验证）** 的还没试过。
> 路径默认相对 `packages/core/src/`。
> 另有一份方案 `REWRITE_PLAN_CLEANROOM.md`（agy，洁净室、换许可证、改写 Skill）。两者的取舍见 §6.3。

## 1. 结论

**可行。推荐只重写长篇核心，不做全量重写。**

| 方案 | 判断 | 理由 |
|---|---|---|
| **A. 长篇核心重写（推荐）** | 做 | 上游长篇链路约 8,600 行（agents 约 3,900 + runner/state 约 4,700），边界清楚；Arc 已有约 2,700 行治理层可以直接当新核心 |
| B. 全量重写 | 不做 | 上游 core + cli + studio 合计约 9 万行，大部分是短篇、影游、互动世界、翻译，和“作者确认的长篇写作”无关 |
| C. 继续在魔改版上补 | 作为对照保留 | 两套真相文件并存的问题（§2.3）越补越重 |

推荐范围：**21 个 Skill 原文全部保留，首版启用 3 个，第二批启用 6 个，其余 12 个归档不加载。** 同仓新建包，沿用 AGPL-3.0-only，旧版保持可运行。

**开工前需要你定三件事：**
1. 许可证路线：本计划保留 Skill 原文，所以必须是 AGPL。想换成 MIT，就不能保留 Skill 原文。
2. 伏笔截止章的含义：截止章当章没回收算不算问题？逾期后才回收要不要提示？（真实 Judge 5/13 的主要分歧就在这里。）建议：当章提示不阻断，过了截止章才阻断，逾期回收提示不阻断。
3. 是否接受首版只支持长篇；短篇、剧本等继续用旧版。

## 2. 盘点中最影响方案的四个事实

### 2.1 上游的写章链里没有“审计不过就修订”
`pipeline/runner.ts` 的 `_executeNextChapterLocked` 实际顺序是：规划 → 组装上下文 → 草稿 → **状态结算** → 审稿（只记录观察）→ 校验状态 → **直接落盘**。
- 审稿意见不会触发改稿，也不拦落盘；审稿调用失败时记为 `review-unavailable`，照样落盘。
- 写章中唯一的自动改稿是字数不达标。按意见修订是另一个独立操作 `reviseDraft`。

所以“草稿→审计→修订→确认→落盘”是 **Arc 的链**，不是上游原样。重写时取上游的规划、上下文、结算，取 Arc 的审计、修订、确认。

### 2.2 当前 Arc 管线完全没有用到内置 Skill
`arc/` 目录没有引用任何 Skill 代码。而且 `arc/llm-adapter.ts` 的提示词只有真相摘要、设定引用和文风规则，**没有上一章正文，也没有章节摘要**。阶段 P 的真实冒烟只证明流程能跑通，不能说明长篇连贯性。这是重写最值得补的地方。

### 2.3 现在有两套互不相通的真相
| | 上游 | Arc |
|---|---|---|
| 位置 | `story/state/*.json` + Markdown 投影 | `arc/truth/story_truth.json` |
| 内容 | 带有效期的事实三元组、伏笔（5 种状态、自由文本回收预期）、章节摘要 | 角色、设定、秘密、伏笔（有截止章）、时间线，逐实体版本号 |
| 缺什么 | 谁知道什么秘密、持有什么物品、明确截止章 | 章节摘要、事实有效期、伏笔推进/延期/作废 |

另外 `initTruth` 在生产代码里只有演示脚本调用：**目前没有办法给自己的新书初始化 Arc 真相**。

### 2.4 上游 agent 依赖多轮工具调用，套餐 CLI 后端现在跑不了
上游每一步都通过 Pi 的工具循环提交结果（`agents/base.ts` 的 `submitStructured`），结算最多 24 轮，审稿最多 16 轮。`arc/cli-adapter.ts` 调用 `claude` 时禁用了工具。因此：
- 重写版要把多轮提交改成“一次提交完整 JSON + 宿主校验 + 最多修复 1 次”。
- 套餐额度无法直接驱动上游原管线，**想用真实模型对比“上游 vs 重写版”，需要 API Key**；没有的话只能和当前 Arc 对比。

## 3. 逻辑链规格

### 3.1 上游现状（重写的行为参照）

| 步骤 | 输入 | 输出 / 状态 | 失败与恢复 | 上游文件 |
|---|---|---|---|---|
| 0 建书 | 书名、题材、目标章数、创作简报 | `story_frame.md`、`volume_map.md`、`roles/`、`book_rules.md`、初始伏笔、第 0 章快照 | 先写临时目录再整体提交；大纲先存草稿；失败保留半成品，用 `reviseFoundation` 续建 | `agents/architect.ts`、`runner.ts`（建书与 `reviseFoundation`） |
| 1 规划 | 用户指令、`current_focus`、`author_intent`、简报、选出的上下文、上一章正文 | 章节备忘 `{goal, body, threadRefs}`；存 `runtime/chapter-N.plan.json` | 没有新指令时复用已存计划，不再调用模型 | `agents/planner.ts`、`pipeline/persisted-governed-plan.ts` |
| 2 组装上下文 | 备忘、真相、大纲、角色卡、摘要、伏笔、参考资料 | `ContextPackage`，每条含来源、理由、摘录、是否受保护；另存选择记录 | 放得下就全放，不调模型；放不下先语义选择，再压缩可压缩部分；受保护内容超预算直接报错 | `agents/composer.ts`、`utils/memory-retrieval.ts` |
| 3 草稿 | 备忘、上下文、书规、文风、字数 | 标题 + 正文 | 正文先存候选稿，重试从候选稿继续；字数不符自动修一次 | `agents/writer.ts`、`pipeline/chapter-revision-candidate.ts` |
| 4 状态结算 | 正文、结算前的状态快照 | 增量：事实增/失效、伏笔增/提及/解决/延期、章节摘要 | 纯函数归约；未知伏笔、章号倒退、跳章都报错 | `agents/writer.ts` 的 `settle`、`state/state-reducer.ts` |
| 5 审稿 | 正文、上下文、上一章正文 | 带原文行号的观察 | 失败降级为一条观察，不阻断 | `agents/continuity.ts`、`pipeline/chapter-review.ts` |
| 6 校验状态 | 新旧状态、正文 | 一致 / 需对账 | 重新结算 1 次；仍不一致则正文照存，标记 `pendingStateProjection`，**下一章被 `STATE_PROJECTION_GAP` 拦住** | `pipeline/chapter-truth-validation.ts`、`chapter-state-recovery.ts` |
| 7 落盘 | 正文、状态、索引 | 章节、状态、投影、快照、索引一次提交 | 多文件事务日志，崩溃后可恢复 | `agents/writer.ts` 的 `saveChapter`、`utils/atomic-file-set.ts` |
| 8 记忆回写 | 章节摘要、伏笔 | 检索索引按结构化状态重建 | 索引可随时删掉重建 | `utils/memory-retrieval.ts` |
| 另：修订 | 指定章、意见 | 新正文，并重放后续状态 | 同样有候选稿 | `runner.ts` 的 `reviseDraft`、`pipeline/chapter-projection-replay.ts` |

两个不必照搬的细节：
- `volume_summaries.md` 会被读取和检索，但这次检索没有找到写入它的代码，“跨卷压缩记忆”很可能没有实际数据。
- `inkos-long-writing` 写明结算时加载 `state-projection.md`，但结算调用关闭了 Skill 注入，这份参考反而在写作等步骤被整份带上。

### 3.2 新链路（目标）

`规划 → 上下文 → 草稿 → 字数检查 → 抽取（合并上游结算与 Arc 声明）→ 审计 ⇄ 修订（≤2）→ 等作者 → 落盘 → 完成`

| 阶段 | 落盘的检查点 | 恢复规则 |
|---|---|---|
| plan | 章节备忘 | 指令和真相版本没变就复用 |
| context | 上下文包 + 哈希 | 真相版本变了就重建 |
| draft | 候选正文 | 先存再做后续步骤，重试不重写 |
| extract | ops + 声明 + 摘要 | 失败只重做抽取，不重写正文 |
| audit / revise | 报告、修订次数 | 已审过的不重复审；到上限转作者 |
| await_author | 提案 | 一直停在这里，重启也不自动落盘 |
| persist | 快照 + 事务日志 | 重入时补完或整体回退 |

与上游的**有意差异**（写进 `DIVERGENCES.md`，不算回归）：未经确认不落盘；状态对不上时提案停住，而不是先存正文再标降级；审计阻断问题会触发修订。

建书同样走提案：`简报 → 框架与分卷 → 角色/设定/秘密 → 书规与初始伏笔 → 作者确认 → 写入 r0`。

## 4. 保留 / 重写 / 丢弃

### 4.1 内置 Skill：全部原文保留

共 21 个目录、41 个 Markdown，约 89 KB，另有根目录一个对外入口 `skills/SKILL.md`。做法：原样复制，记录来源提交和每个文件的 SHA-256，测试校验没被改动。要调整就写 Arc 自己的补充 Skill，不改原文。

| Skill | 上游如何激活 | 依赖 | 安排 |
|---|---|---|---|
| `inkos-long-writing` | 长篇必需 | 4 个参考文件 | **首版**，规划/草稿/修订/建书 |
| `inkos-story-review` | 长篇推荐，审稿与修订时加载 | 1 个参考文件 | **首版**，语义审稿 |
| `inkos-story-deslop` | 代码里没有自动激活，靠对话点名 | 1 个参考文件 | **首版**，作者主动“去 AI 味”时用 |
| `inkos-story-import` | 导入流程 | 提到 `import_chapters`、`ingest_material`、`manage_book_reference` | 第二批，需实现对应能力 |
| `inkos-continuation-writing` | 续写类作品 | 导入产物 | 第二批 |
| `inkos-fanfic-writing` | 同人类作品 | 外部正典 | 第二批 |
| `inkos-spinoff-writing` | 番外类作品 | 母本真相（只读） | 第二批 |
| `inkos-imitation-writing` | 仿写类作品、文风分析 | 写入作者偏好候选 | 第二批 |
| `inkos-long-story-analysis` | 文风分析 | `ingest_material`、`manage_book_reference` | 第二批 |
| `inkos-long-market-research` | 市场雷达 | 联网搜索 | 归档 |
| `inkos-short-writing`、`inkos-sales-package-review` | 短篇流程 | 短篇管线 | 归档 |
| `inkos-short-market-research`、`inkos-short-story-analysis` | 靠对话点名 | 搜索 / 素材 | 归档 |
| `inkos-script-writing`、`inkos-storyboard` | 剧本 / 分镜必需 | 各自管线 | 归档 |
| `inkos-interactive-film` | 影游必需 | 剧情图引擎 | 归档 |
| `inkos-play-world`、`inkos-play-illustration` | 互动世界 / 插画 | SQLite、生图 | 归档 |
| `inkos-story-cover` | 封面 | 生图服务 | 归档 |
| `inkos-translation` | 翻译必需 | 翻译管线 | 归档 |

归档 = 文件在、许可证在、不出现在可用列表里。没有对应能力却让模型看到它，只会诱导它调用不存在的工具。

**加载器必须守住的契约**（`skills/external-loader.ts`、`agent/skill-tool.ts`）：
- frontmatter 必须有 `name`（≤64 字符）和 `description`（≤1024 字符）；清单 ≤2 MB，单个参考 ≤512 KB；拒绝符号链接和越界路径。
- 正文里写明的 `references/…`、`examples/…` 整份加载；没写明的按任务文本检索片段。
- 同名时后加载的覆盖先加载的，用户和项目 Skill 可以替换内置。
- 注入时保留那句边界说明：Skill 只是方法，不是作者意图、不是正典、不改变输出格式、不授予写权限。

**唯一有意的改动**：参考文件按步骤分配，而不是每步全带。例如 `foundation-design` 只给建书，`state-projection` 给抽取，`reader-contract` 给规划、草稿和审稿。不改原文，同时省 token。

**上下文格式依赖**：长篇 Skill 会提到“章节备忘”“活跃伏笔”“受治理的上下文”。新版保留 `ContextPackage` 的字段和 `goal / body / threadRefs`，Skill 原文就不用改。

### 4.2 数据格式

| 数据 | 处理 |
|---|---|
| Arc `story_truth.json`（v1） | 升级到 v2，自动迁移，保留原文件备份 |
| Arc 提案、快照、trace、评测、偏好 | 沿用 |
| 上游 `state/*.json` | 提供一次性导入，**生成待确认提案**。事实、摘要、伏笔可机械转换；“谁知道哪个秘密”“物品归属”“截止章”原数据里没有，由模型建议、作者确认 |
| 上游 Markdown 真相 | 只作为导入来源；新版 Markdown 是只读投影，不反向解析 |
| 上游作品清单、会话记录、`memory.db` | 不兼容；检索索引重建 |

导入只读源目录，写到新目录，不原地改写旧书。

### 4.3 Arc 治理层成为新核心

| 模块 | 处理 |
|---|---|
| `truth` `proposal` `tools` `author-memory` `trace` `inspect` `eval/*` | 迁移，基本不动 |
| `truth.ts` | 升 v2：加章节摘要、事实有效期、伏笔状态 |
| `chapter-job.ts` | 改写：增加 plan / context / extract |
| `llm-adapter.ts` | 拆成提示词、抽取、传输三块 |
| `audit.ts` | 保留确定性检查，接入语义审稿；修正伏笔截止语义 |
| 落盘 | 改用多文件事务，替代现在逐个文件写入再补账 |
| 对上游的依赖 | 现有 4 个文件引用上游（传输、配置、作品清单、风险类型），隔离到一个适配层 |

### 4.4 长尾功能

| 功能 | 建议 |
|---|---|
| 对话页 | 首版不做；写作指令用工作台输入框 |
| 章节导入 | 第二批 |
| 导出 | 首版只做 Markdown / TXT，EPUB 第二批 |
| 短篇、剧本、分镜、影游、互动世界、翻译、封面、市场雷达 | 不重写，需要时用旧版 |
| TUI、守护进程定时写作、通知 | 不做；无人值守写作与“作者确认”冲突 |
| AIGC 外部检测 | 不做，依赖第三方服务 |

## 5. 新架构与阶段

### 5.1 模块

```text
packages/
  core/ studio/ cli/     旧版，冻结，作为对照
  arc-engine/
    domain/      truth v2、ops 归约、提案、审计（纯函数，不碰文件和模型）
    store/       多文件事务、快照、迁移、上游导入
    context/     候选收集、预算、选择、压缩
    skills/      加载器、按步骤分配、来源清单
    steps/       plan / draft / extract / review / revise / foundation
    model/       StructuredCompleter：claude-cli、api、scripted
    jobs/        章节与建书状态机、trace、预算
    eval/        评测、Judge、RSI
  arc-server/    Hono + SSE，沿用现有契约
  arc-web/       最小工作台
apps/desktop/    沿用 Electron，切换到新服务
vendor/inkos-skills/   21 个 Skill 原文 + 哈希清单 + LICENSE
```
规则：`arc-engine` 不得引用旧 `core`；API Key 传输层首版可以包一层旧实现，限定在一个文件里，后续再替换。

### 5.2 数据模型 v2 与状态机
- **真相**：`revision`、`characters`、`settings`、`secrets`、`facts`（主语/谓语/宾语/生效章/失效章）、`hooks`（`open / progressing / deferred / resolved / superseded` + 可空 `dueByChapter`）、`timeline`、`summaries`。
- **提案**：沿用 `draft → audited → awaiting_author → confirmed → committed → reverted / rejected`，增加上下文包哈希、使用的 Skill 及哈希、模型与后端，便于追溯。
- **章节任务**：§3.2 的阶段；状态 `running / awaiting_author / halted / done / rejected`。

### 5.3 模型后端
统一接口：`submit(messages, schema) → { value, usage }`。

| 后端 | 结构化输出 | 状态 |
|---|---|---|
| claude-cli（默认） | 本机 CLI 有 `--json-schema` 参数，**（待验证）**；不行就用现有的文本 JSON + 修复 1 次 | 现有方式已实跑 1 章 |
| API Key | 单次工具调用或 JSON | 传输可复用，未用真实密钥测过 |
| scripted | 脚本回放 | 已有 |

长正文不放进 JSON：草稿走纯文本，抽取单独一次调用。agy CLI 后端等首版稳定后再评估。

### 5.4 Studio 最小页面与打包
1. **工作台**：管线、提案差异、确认/豁免/拒绝/撤销
2. **新建书**：简报 → 看框架 → 确认（目前缺失）
3. **章节**：阅读、手改、看审计证据
4. **真相**：五类实体 + 摘要，修改走提案
5. **评测与 RSI**
6. **设置**：模型后端、预算、作者偏好

打包沿用现有 Electron 流程。体积主要来自 Electron 本身，重写不会明显变小。新版先用独立的 App 名和数据目录，与旧版并存。

### 5.5 阶段计划

工时按本仓库实测校准：两段集中开发（01:06–02:29、10:38–11:30，共约 2 小时 15 分，两个 agent 并行）新增约 1.25 万行代码与测试（含锁文件）。下表全部是 **（估算）**，指 agent 实际工作时间，不含你的审阅和等额度恢复。

| 阶段 | 产出 | 验收 | 新增/改写行数 | agent 时间 |
|---|---|---|---|---|
| **R0 定规格** | 三项决定、`DIVERGENCES.md`、Skill 入库与哈希、CLI `--json-schema` 试验 | 21 个 Skill 哈希一致；试验有实测结论 | 300–600 | 30–60 分 |
| **R1 领域与存储** | 真相 v2、归约、事务、迁移、提案 | 移植测试全过；与上游归约器差分一致；每个写入点断电重启后数据完整 | 2,000–3,000 | 1–2 小时 |
| **R2 Skill 与上下文** | 加载器、按步分配、上下文组装 | 加载器测试全过；固定输入下来源集合符合预期；受保护内容不丢 | 1,500–2,200 | 1–1.5 小时 |
| **R3 章节链路** | 六个步骤、两个后端、状态机 | 脚本模型跑 3 章；每个阶段中断都能续跑；套餐实跑 3 章 | 2,000–3,000 | 1.5–2.5 小时 |
| **R4 建书与页面** | 建书提案、服务、6 个页面 | 从空目录建一本**非演示**的书并写到第 3 章；现有 API 契约测试通过 | 2,000–3,000 | 1.5–2.5 小时 |
| **R5 质量对照与切换** | 10 章对照、导入、打包 | 见 §5.7；App 启动/退出验证 | 500–1,000 | 1–2 小时 + 你审阅 2–4 小时 |

合计约 8,000–13,000 行（含测试），agent 时间约 6.5–11.5 小时。每阶段独立提交，另一个模型可以接手。**在 R3 结束时做一次去留决定**，不满意就停，损失限于新包。

**额度**：实测当前一章 3 次调用、14,128 token。新链路多了规划、Skill、上一章正文和语义审稿，估算每章 5–9 次调用、4–9 万 token。R3 + R5 约 25 章次，即 100–225 万 token。开发本身消耗的额度没有计量过，无法给出可信数字。

### 5.6 上游测试怎么当 oracle

上游 core 现有 151 个测试文件，其中 7 个是 Arc 的。不整体搬，按三类用：

| 用法 | 测试 |
|---|---|
| **直接移植**：不涉及模型，改引用即可 | `state-reducer`、`runtime-state-store`、`state-projections`、`state-validator`、`atomic-file-set`、`external-skill-loader`、`skill-registry`、`length-metrics`、`local-search` |
| **提取场景重写**：绑定上游类，但场景有价值 | `chapter-revision-recovery.flow`、`projection-replay.flow`、`longform-harness.flow`、`context-compaction.flow`、`foundation-revision.flow`、`persisted-governed-plan` |
| **原样保留**：现有 `arc-*` 与 Studio API 测试 | 新包必须全过；行为改变须先写进 `DIVERGENCES.md` |

再加一层**差分测试**：同一串状态增量同时喂给上游归约器和新归约器，比较事实、伏笔、摘要。不为迁就新实现改预期；确属有意差异的登记原因。

测试只能证明行为一致，**不能证明小说写得更好**，所以 R5 需要真人对照。

### 5.7 质量对照
同一本书、同一份简报、同一模型，各写 10 章：当前 Arc vs 重写版；有 API Key 时再加上游原版。隐去来源，由你逐章选更好的一版并记录：前后矛盾数、遗忘伏笔数、要手改的段落数。
切换条件（建议）：矛盾与遗忘不多于旧版，且你在 10 章里至少 6 章选新版。样本小，只用于决定是否切换，不写成指标。

### 5.8 风险与回滚

| 风险 | 应对 |
|---|---|
| 一次性提交 JSON 不如多轮工具稳定 | R0 先试；保留修复重试和“抽取失败即阻断” |
| 抽取漏掉事实，后续越写越偏 | 抽取后与正文对账；作者确认时看真相差异 |
| 语义审稿误报多，打扰作者 | 先校准 Judge；语义意见默认只提示，确定性检查才阻断 |
| 上下文变长，套餐限流 | 按步分配参考文件；单章预算熔断 |
| 重写拖长，旧版也没人管 | 每阶段可停；旧版只修阻断性问题 |
| 旧书导入丢信息 | 只读导入，生成提案，原目录不动 |

**回滚**：开工时给当前提交打标签，旧包与旧 App 不删。新版使用独立包、独立数据目录，删掉新包即可回到现状。切换后旧版至少保留到新版写完一本书。

## 6. 许可证与贡献边界

> 以下是工程上的保守判断，不是法律意见。若要对外发布闭源或 MIT 版本，请先咨询律师。

### 6.1 按本计划执行
- Skill 原文来自 InkOS（AGPL-3.0-only）。原文随产品分发，且实现参照了上游源码，**整个新版按 AGPL-3.0-only 发布**。
- 保留 `LICENSE`、上游署名、来源提交号；标明哪些文件改过。
- 把 `.app` 发给别人，要同时提供对应源码；作为网络服务开放给他人使用，也要提供源码。只在自己电脑上用，没有这项义务。

### 6.2 简历怎么写
可以写：
> 基于开源项目 InkOS（AGPL-3.0）重构长篇写作 Agent 核心：设计带版本的故事真相、作者确认后才落盘的提案状态机、可续跑章节任务和四维确定性审计；保留上游内置 Skill 作为写作方法层，并以上游测试和差分测试验证行为。

- 重写没做完之前，只能写“二次开发”，不能写“重构完成”。
- Skill 方法论、原始写章链路、多模型传输是上游的；如实说明代码由 AI 编码代理协助完成，自己负责的是目标、取舍和验收。
- 只报实测：1 章真实模型 85.2 秒 / 14,128 token；真实 Judge 5/13（1 次运行）。不写“质量提升 X%”。

### 6.3 为什么不采用洁净室方案
`REWRITE_PLAN_CLEANROOM.md` 的 MVP 边界、页面精简思路值得参考，但不适合这次目标：
- 它要求改写或丢弃全部 Skill，与“保留内置 Skill”相反。
- 它称可以换成 MIT / Apache-2.0，但执行者（包括两个模型）已经通读并改过上游源码，不满足“读规格的人与写代码的人隔离”的洁净室前提。
- 它计划沿用的 `Dashboard.tsx`、`index.css` 是在上游文件上改出来的；`arc/` 也不是零耦合，有 4 个文件引用上游。
- 85% 代码缩减、前端小于 400 KB 都是目标，没有实测。

如果将来确实要换许可证，应另起项目，由没接触过上游源码的人或流程，只依据公开规格实现，并重新写全部 Skill。

## 7. 下一步
你确认 §1 的三件事后，从 R0 开始。R0 只有规格、Skill 入库和一个 CLI 试验，做完就能知道最大的技术风险（套餐后端的结构化输出）是否成立。

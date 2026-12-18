# AGENTS.md — `arc-next/` 代码地图

本目录是 Arc Next 主开发目录。项目定位、铁律、贡献边界与当前状态见仓库根目录 [`../AGENTS.md`](../AGENTS.md)；规划见 [`../docs/arc/ROADMAP.md`](../docs/arc/ROADMAP.md)。本文件只讲**代码怎么组织、改动从哪里下手**。

## 1. 四个进程层

| 层 | 目录 | 职责 | 允许依赖 |
|---|---|---|---|
| 共享契约 | `src/shared/` | 领域类型（`domain.ts`）、全部请求方法（`contract/*.ts`）、进程间消息（`ipc.ts`） | 只有 `zod` |
| 引擎 | `src/engine/` | SQLite、写作任务、模型调用、评测；运行在 `utilityProcess` | `shared`、Node |
| 主进程 | `src/main/` | 窗口、API key 保管（`keys.ts`）、把界面请求转给引擎 | `shared`、Electron |
| 界面 | `src/ui/` | React 页面，只通过 `window.arc` 发请求 | `shared`、React |

`tests/architecture.test.ts` 会检查这些依赖边界、契约与处理器一一对应，以及代码里没有解释性注释。

## 2. 一次请求怎么走

```
界面 call("facts.list", input)            src/ui/lib/bridge.ts
  → preload  window.arc.request           src/preload/index.ts
  → 主进程   按 requests[m].host 分流      src/main/index.ts
       host = "main" → keys.ts 处理（API key 永不进引擎）
       host = "engine" → postMessage 给引擎
  → 引擎外壳 parentPort 收发               src/engine/main.ts
  → 引擎核心 createEngine().dispatch       src/engine/app.ts
  → 分发器   权限 + 输入校验 + 输出校验     src/engine/commands.ts
  → 处理器   handlers/facts.ts             src/engine/handlers/*.ts
  → Store（写）/ Queries（只读连接）        src/engine/store.ts / queries.ts
写入后 Store 发出 ChangeEvent{topic, bookId} → 界面按 refreshOn 自动重新拉取
```

## 3. 目录速查

```
src/shared/
  domain.ts            事实实体、提案、任务、设置、后端清单 BACKENDS 等 zod 模型
  contract/<area>.ts   area = 方法名前缀；每个方法声明 level / input / output / host / async / refreshOn
  contract/index.ts    合并成 requests，导出 Method / Input / Output / ErrorCode / ChangeEvent
  ipc.ts               对外统一入口：转出 contract，并定义引擎 ↔ 主进程消息
src/engine/
  main.ts              进程外壳：只做 parentPort 消息收发和 key 请求转发
  app.ts               createEngine()：打开数据库、组装 Store / 任务 / 评测 / 模型后端，返回 dispatch
  commands.ts          createCommands()：调用方权限、输入输出 zod 校验、启动不一致时拒绝写入
  handlers/<area>.ts   每个前缀一个文件，只做“方法 → 服务”的薄映射
  handlers/types.ts    Services（处理器可用的依赖）与 Handlers<area> 类型
  store.ts / queries.ts  唯一写入口 / 只读查询；db/ 下是表结构、触发器、备份
  jobs/kinds.ts        写作任务类型注册表（foundation / volume / chapter → 阶段与执行函数）
  jobs/runner.ts       可恢复长任务、步骤缓存、预算熔断；StepContext 定义在此
  steps/               各写作步骤（建书、分卷章纲、章节、抽取、核验、润色、提示词）
  context/             上下文组装（assemble.ts）、分卷与下一章查询（volumes.ts）、术语本地化、检索
  models/types.ts      Backend / ModelCall / ModelRequest / ModelReply
  models/registry.ts   后端注册表 BACKEND_FACTORIES：后端名 → 创建函数
  models/*.ts          claude / agy CLI、DeepSeek / Gemini API、额度账本、计价
  eval/                评测用例、受限自改进、Judge 校准（market-cases.ts 是市场雷达规则用例）
  works/               作品提炼：sample.ts 本地统计与取样，extract.ts 提示词、输出格式和核对，service.ts 串起来，store.ts 只追加的表
  market/              市场雷达：page.ts 打开单个公开页面，charts.ts 公开榜单白名单与解析，checks.ts 确定性规则，analyze.ts 提示词与输出格式，service.ts 串起来，store.ts 只追加的表
  skills/              写作 Skill 加载与启动 SHA-256 校验；`assets/arc-skills/` 是 Arc 自己写的方法（导入、续写、同人、番外、仿写、拆书），可以直接改，打包时一起带上
src/ui/
  main.tsx             挂载入口
  app/App.tsx          外壳与当前全部页面状态
  app/pages.ts         页面注册表 PAGES（id、名称、图标、受众 writer/developer、是否需要选中书）
  pages/*Panel.tsx     各页面
  components/          跨页面复用组件（图标、任务进度条、核验问题视图）
  lib/bridge.ts        call() / onChange()：唯一接触 window.arc 的地方
  lib/use-arc.ts       useArcQuery(method, input)：拉取并按契约 refreshOn 自动刷新；useArcAction
  lib/types.ts         由契约推导的界面类型别名
  lib/labels.ts        枚举 → 中文名称
  lib/format.ts        错误、金额、实体摘要等格式化
```

## 4. 常见扩展怎么做

**新增一个请求方法 `foo.bar`**
1. 在 `src/shared/contract/foo.ts` 加 `"foo.bar": method(level, input, output, options)`；新前缀要在 `contract/index.ts` 合并。
2. 在 `src/engine/handlers/foo.ts` 实现同名处理器；新前缀要在 `handlers/index.ts` 合并。漏写会编译失败。
3. 读方法必须写 `refreshOn`（数据随哪些事件变化）；写方法在 Store 里 `emit` 对应 topic。
4. 界面直接 `useArcQuery("foo.bar", input)` 或 `call("foo.bar", input)`，无需改 preload 与主进程。

`level` 含义：`read` 只读；`reversible` 可撤回；`external` 会花钱或访问网络；`critical` 改变已确认事实或安全设置。写作步骤（`caller: "step"`）只能调用 `read` 与 `proposals.create`。

**新增一个模型后端**：`domain.ts` 的 `BackendName` 与 `BACKENDS` 加一项，`models/registry.ts` 的 `BACKEND_FACTORIES` 加创建函数（漏写会编译失败）。API 类后端复用 `createApiBackend`，在 `models/api.ts` 补服务配置与计价。

**新增一种写作任务**：`domain.ts` 的 `JobSpec` 加一个 `kind`，`jobs/kinds.ts` 的 `JOB_KINDS` 声明它用到的阶段和执行函数，执行函数放在 `steps/`，通过 `StepContext` 调模型、存步骤、出提案。

**新增一个页面**：`ui/app/pages.ts` 的 `PAGES` 加一项，页面放进 `ui/pages/`，数据用 `useArcQuery` 自取，不往 `App.tsx` 堆状态。

**换一个运行宿主**（如云端服务）：`createEngine()` 不依赖 Electron，只需另写一个外壳，提供 `emit` 与 `key` 两个回调，把请求交给 `dispatch`。

## 5. 常用命令（在 `arc-next/` 执行）

- 类型检查：`npm run typecheck`（开启 `noUnusedLocals` / `noUnusedParameters`）
- 构建：`npm run build`
- 系统 Node 测试：`npm test`；Electron Node 测试：`npm run test:electron`（两个运行时都要全过）
- 脚本模型联调（不花额度）：`ARC_NEXT_DATA_DIR=$(mktemp -d) ARC_NEXT_SCRIPTED=1 npm run dev`
- 打包：`npm run package`、`npm run dmg`（签名见 `docs/SIGNING.md`）

## 6. 硬约束

- 不引用仓库根 `packages/*` 旧代码。
- 新方法写进 `assets/arc-skills/arc-*/SKILL.md`（中文、自己的话），在 `skills/packs.ts` 的 `OWN` 里登记；作品提炼用的是拆书和仿写两份
- 严禁修改 `assets/inkos-skills/` 下任何上游 Skill 原文（启动时有 SHA-256 校验）；保留 AGPL 署名（About 面板、`package.json`、`LICENSE`）。
- 代码里不写解释性注释，只保留编译器指令（如 `/// <reference>`）；命名与文件位置本身要能说明用途。
- 模型步骤只拿只读连接；事实与章节只能经“提案 → 作者确认”写入，数据库触发器兜底。
- 联调、评测、耐久测试用 `deepseek-flash / low`，不得擅自改正式创作默认的全 `claude` 配置。

## 7. 分层生成：大纲 → 分卷章纲 → 章节

| 层 | 任务 | 读到的卡片 | 产出（都要作者确认） |
|---|---|---|---|
| 全书大纲 | `foundation` | 市场定位与卖点、套路、结构方法、世界观（`JobSpec.cards`，可选） | 纲领、书规、分卷、人物伏笔；卡片存为 `setting/card-*` |
| 分卷章纲 | `volume`（`steps/volume.ts`） | 同上，从 `setting/card-*` 读取 | 本卷尚未写的每章一条 `outline/chapter-N`，每次最多 30 章一批 |
| 章节 | `chapter` | 只有文风卡 `setting/card-style` | 规划把本章章纲细化成场景；上下文带本章和下一章章纲 |

按卷折叠：写新一卷章纲时，`volume` 任务先为已写完、还没有回顾的前一卷生成卷回顾（`recap` 步骤，用分卷章纲那一档模型），存为 `summary/volume-N`，和章纲放在同一份提案里给作者确认。写章组装上下文时（`context/assemble.ts`），有回顾的已完结卷：回顾进“往卷回顾”（最近一卷必带），该卷的逐章摘要、时间线、事实收起；当前卷和下一章章纲里都没出现的人物、物品也收起。收起的内容只在名字或全文检索命中时带回，最多 `maxPassages` 条；`Pack.archived` 记收起的条数。`trials/fold-curve.ts` 用合成数据对比折叠前后的未放入项增长。

`OUTLINE_LAYER_CARDS` 决定哪些卡片不进章节上下文。界面通过 `chapters.next` 知道下一章属于哪一卷、有没有章纲。

## 8. 市场雷达

| 来源档位 | 谁发起 | 存法 |
|---|---|---|
| 不给资料 | 无网络请求 | 报告不许有证据和市场数字（`L0_HAS_NUMBER`） |
| 作者粘贴 / 作者给的一个公开链接 | 作者点击；先读 robots，遇到验证页、需要登录或空页面就报 `needsPaste` | `market_sources`，只存提取后的文字，不存整页 HTML |
| 公开榜单白名单（纵横、七猫、番茄分类、晋江月榜） | 作者手动点“读取”，同一榜单每天最多一次 | 同上，另存结构化条目；番茄书名用特殊字体隐藏，不破解，只取名次、状态、在读人数 |

- 分析模型由 `Settings.market` 决定，默认 `deepseek-flash / low`，在设置页“每个环节用哪个 AI”里改。
- 报告先跑 `checks.ts` 的规则：证据必须是资料原文、数字必须能在引用的证据里找到、至少两个方向且都有反信号、必须写看不到的东西；第一次不合格会让模型重写一次，第二次仍有问题就照实标在报告上。书名泄漏、单一来源、资料过期只提示。
- 雷达不会改故事：写作步骤和上下文组装不读 `market_*` 表（`tests/architecture.test.ts` 守护）。建议卡片只有两条去向：预填“新建作品”的卡片，或用 `market.apply` 为已有作品生成一份作者提案，确认后才写入 `setting/card-*`，再按第 7 节的分层规则进入大纲、分卷或章节。
- 新增榜单：在 `charts.ts` 的 `CHARTS` 加一项并写解析函数，把真实页面裁剪成 `tests/fixtures/market/*.html` 夹具并加解析测试；起点不做。

## 9. 作品提炼

- 作者粘贴或选一个 txt 文件（500–400,000 字），`works.extract` 先在本地数章节、句长、短句和对话比例；长作品只取开头、中段、结尾共约 2.4 万字给模型。用的模型与市场雷达同一档（`Settings.market`，设置页“资料分析”）。
- 产出文风卡、结构卡、世界观卡，每张卡要有原文短摘作依据。`extract.ts` 的核对：卡片里不能有 20 字以上和原文一字不差的片段，依据必须能在原文里找到，每张卡至少一条依据；第一次不合格会重写一次，第二次仍有问题就照实标出。
- 结果存 `work_profiles`（只追加，只存原文哈希不存原文）。去向和市场雷达一样：预填“新建作品”，或 `works.apply` 生成作者提案写入 `setting/card-style`、`card-structure`、`card-world`。世界观卡和结构卡只进大纲和分卷章纲，文风卡进每章正文。写作步骤不读 `work_*` 表（`tests/architecture.test.ts` 守护）。

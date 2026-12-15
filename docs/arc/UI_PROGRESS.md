# Arc UI 重塑与视觉验证进度（`arc/ui-liquid-glass`）

- **工作目录**：`/Users/hzh/Arc-ui`（git worktree，分支 `arc/ui-liquid-glass`，未触碰 `~/Arc` 及 `packages/core`）
- **本地设计规范检查**：已排查 `~/.claude`、`~/.codex`、`~/.agents`、`~/.t3`、`~/.config`，本机无 Apple Design / Liquid Glass skill，严格遵循 Apple HIG Liquid Glass 原则实现。

## 已完成项

1. **品牌重塑与上游署名（AGPL-3.0-only）**
   - 页面标题与图标更新为 **Arc Studio**（`packages/studio/index.html`）。
   - 新增 `ArcLogo`（`packages/studio/src/components/InkosLogo.tsx`，保留 `InkosLogo` 兼容别名）。
   - 新增「关于 Arc」弹窗（`packages/studio/src/components/AboutArcDialog.tsx`），并在侧边栏底部、顶栏信息按钮、工作台页脚与语言选择页保留 **基于 InkOS (AGPL-3.0-only)** 上游署名与核心铁律说明。

2. **Apple HIG Liquid Glass 功能层与无障碍降级**
   - `packages/studio/src/index.css` 新增 `.arc-glass-regular` / `.arc-glass-elevated` / `.arc-glass-capsule` / `.arc-glass-pill-active` 材质令牌与类：仅用于浮动侧边栏与浮动顶栏胶囊工具栏，无固有色底，单色高对比文字，同心圆角（`24px` 外壳 + `14px`/胶囊内控件）。
   - 内容层（章节管线、真相文件、审计结果、确认提案、书籍卡片）统一使用 `.arc-surface-card` 标准不透明材质，绝不滥用毛玻璃。
   - 顶栏下方与侧边栏滚动区上下边缘配置 `.arc-scroll-edge-top` / `.arc-scroll-edge-bottom` 渐隐过渡。
   - 完整支持 `@media (prefers-reduced-transparency: reduce)` 实体降级、`@media (prefers-reduced-motion: reduce)` 减动效及 `:focus-visible` 键盘焦点可见。

3. **作者工作流主界面重塑（一等公民）**
   - 新增 `packages/studio/src/components/workbench/ArcWorkbenchData.ts` 与重塑 `packages/studio/src/pages/Dashboard.tsx`：
     - **章节管线状态**：可视化 6 阶段轨道（`大纲 → 草稿 → 审计 → 修订 → 确认 → 落盘`），优先映射真实 `/api/v1/books/:id` 章节数据，无章节时展示带清晰标注的示例占位数据。
     - **真相文件**：按 `全部 / 角色 / 设定 / 伏笔 / 时间线` 分类，优先接入真实 `/api/v1/books/:id/truth` 并支持跳转 `TruthFiles` 编辑。
     - **审计结果**：展示高/中/低优先级连续性与设定冲突，优先读取真实章节 `observations`，无数据时展示带明确标注的示例审计条目。
     - **确认提案**：提供变更前/后 diff 预览与可交互的 `确认 / 拒绝 / 撤销` 状态流转。

4. **实机启动与视觉截图验证**
   - 使用干净测试目录 `test-project` 启动本地服务（无密钥/隐私信息），通过 headless Chrome + Playwright 截取桌面宽屏（浅色/深色/确认提案区）与 390px 窄屏共 4 张截图并完成人工目视核验：
     - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-desktop-light.png`
     - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-desktop-proposals-light.png`
     - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-desktop-dark.png`
     - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-narrow-light.png`

## 未完成 / 占位项（待核心后端接口接通）

- **章节管线 6 阶段状态机**：当前 `GET /api/v1/books/:id` 仅返回章节基础元数据与 `observations`，尚无独立 `pipelineStage` 字段；真实书籍目前基于字数/审计数/SSE 写作态推演，无书时使用标注清晰的示例数据。
- **结构化审计接口**：当前优先展示章节 `observations`，若为空则显示标注「示例数据 · 待接入核心审计接口」的占位条目。
- **作者确认提案接口**：后端尚无提案列表与 `approve / reject / undo` 落盘 API，目前为前端本地交互预览（UI 中已显式标注「示例交互预览 · 待接入核心提案确认接口」），待 `arc/core` 提供接口后直接替换数据源即可。


---

## 阶段 B & 阶段 D 进展（接口契约 + 前端接入真数据）

### 阶段 B（Commit `e3739c1b`）
- 只读对齐 `~/Arc/packages/core/src/arc/{proposal,chapter-job,audit,truth,trace,citation,hash,paths}.ts`，产出完整前后端契约 [STUDIO_API_CONTRACT.md](file:///Users/hzh/Arc-ui/docs/arc/STUDIO_API_CONTRACT.md)。

### 阶段 D 前端（当前提交）
- **新增前端 Arc API Client**（`packages/studio/src/lib/arc-api.ts`）：
  - 对接全部契约端点：`GET /arc/truth`、`GET /arc/pipeline`、`GET /arc/audits`、`GET /arc/proposals`、`POST .../approve`、`POST .../reject`、`POST .../undo`、`POST /arc/chapters/:chapter/resume`。
  - 实现 `ArcApiError` 与 `formatArcErrorForAuthor`，显式解析并向作者提示 `409 ARC_HUMAN_EDITED`（含 expected/actual hash）、`422 ARC_UNRESOLVED_CONFLICTS`（含缺失 `blockingCodes`）、`409 ARC_PROPOSAL_STALE`、`409 ARC_REVERT_NOT_LATEST`、`409 ARC_JOB_HALTED` / `429 ARC_BUDGET_EXCEEDED`。
- **升级数据映射层**（`packages/studio/src/components/workbench/ArcWorkbenchData.ts`）：
  - 移除默认示例数据填充；新增 5 类结构化真相映射（含 `secret`）、Core 8 阶段 → UI 6 阶段映射、`blocker/major/minor` 严重度映射与提案 diff 投影。
- **改造主工作台**（`packages/studio/src/pages/Dashboard.tsx`）：
  - 优先展示 Arc 真数据，无书/无数据时展示明确标注的空状态（不把示例数据冒充真数据）。
  - 提案「确认 / 拒绝 / 撤销」按钮接入 API：支持 `422 ARC_UNRESOLVED_CONFLICTS` 阻断冲突豁免确认、支持 `409 ARC_HUMAN_EDITED` 保护阻断显式告警并自动滚动定位、支持 `halted` 预算熔断卡片「提高预算并续跑」。
  - 保持 Liquid Glass 功能层与无障碍降级不变。
- **单元测试**（`packages/studio/src/lib/arc-api.test.ts`）：
  - Mock fetch 覆盖真数据加载、未初始化 vs 404 区分、`409 ARC_HUMAN_EDITED`、`422 ARC_UNRESOLVED_CONFLICTS`、approve/reject/resume payload 与 8 态→6 阶段映射（17/17 全部通过）。
- **新增截图验证**：
  - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-d-empty-state.png`（来源：本地真实启动 `test-project`，验证无书空状态）
  - `/Users/hzh/Arc-ui/docs/arc/screenshots/arc-d-contract-live-error.png`（来源：Playwright `page.route` 按 `STUDIO_API_CONTRACT.md` 注入模拟真数据 + 触发 `409 ARC_HUMAN_EDITED`）

### 待合流项（供 Claude / 后续接力）
- 待 `arc/core` 侧的 Studio API 后端路由合并进同一分支后，无需修改前端调用路径，工作台会自动从 `Arc 后端接口待接入（404）` 切换为 `Arc 真数据 · rN`。


---

## 阶段 F 前端小修（消除真数据计数与审计空态误导）

- **章节数优先使用 Arc 管线计数**：新增 `resolveDisplayedChapterCount`（`ArcWorkbenchData.ts`），活动书目有 Arc pipeline 数据时优先显示 Arc 章节数并标注来源（如 `Arc N 章` / `N 章 · Arc 管线`），无 Arc 数据时回退上游 `chaptersWritten` 并标注 `书目索引`，消除「Arc 已有章节但书目旁仍显示 `(0)`」的误导。
- **审计空状态四态区分**：新增 `deriveAuditEmptyState`（`ArcWorkbenchData.ts`），在右上角徽章与空态文案中明确区分：
  - `not_connected`（暂无审计记录）
  - `never_audited`（已接入 Arc 审计 · 尚未审计任何章节）
  - `resolved_after_revision`（已接入 Arc 审计 · 冲突已修订通过，附已审章数）
  - `passed_clean`（已接入 Arc 审计 · 全部通过无冲突，附已审章数）
- **文案与错误码顺手清理**：确认工作台已无残留「示例/占位」字样；在 `arc-api.ts` 补齐 `503 ARC_MODEL_UNAVAILABLE` 与 `429 ARC_MODEL_RATE_LIMITED` 作者友好提示。
- **验证**：Studio `typecheck`、`build`（client + server）全过；`vitest` 4 文件 20/20 通过。


---

## 阶段 G 前端：工作台自动刷新（无闪烁 + 可见性感知 + 错误保留）

- **新增纯函数模块**（`packages/studio/src/lib/arc-polling.ts`）：
  - `deriveArcPollIntervalMs`：管线有 `running` / `halted` / `awaiting_author` 或提案有非终态（`draft`/`audited`/`awaiting_author`/`confirmed`）时每 `5s` 自动轮询；全部空闲或无活动书目或未接入时停止轮询；`document.visibilityState === "hidden"` 时立即暂停。
  - `mergeArcBundleRefresh`：已有 `live` 数据时遇到刷新失败（`mode: "error"`）保留旧的 `truth` / `pipeline` / `audits` / `proposals`，仅挂上 `error` 告警，绝不清空界面成空状态。
- **接入 Dashboard**（`packages/studio/src/pages/Dashboard.tsx`）：
  - 监听 `visibilitychange` 暂停/恢复轮询，切回前台时立即静默刷新一次；
  - `refreshArcBundle` 支持 `silent: true`（后台轮询与 `approve/reject/undo/resume` 后无闪烁增量更新）与 `arcRequestSeqRef` 竞态保护；
  - 活跃轮询时顶部轻量展示 `自动同步 5s` 胶囊。
- **单元测试**（`packages/studio/src/lib/arc-polling.test.ts`）：覆盖活跃轮询、空闲停止、页面不可见暂停、无书/非 live 不轮询、错误保留旧数据与恢复清错。


---

## 阶段 J 前端：写下一章 Arc 模式入口（提案确认关卡）

- **API 客户端**（`packages/studio/src/lib/arc-api.ts`）：
  - 新增 `writeNextArcChapter(bookId, body)` 调用 `POST /api/v1/books/:id/arc/chapters/write-next`，同时兼容 `200 { job, proposal }`（同步到达 `awaiting_author`/`halted`）与 `202 { status: "running", chapter }`（异步入管线）。
  - `formatArcErrorForAuthor` 为 `503 ARC_MODEL_UNAVAILABLE` 增加 `action: "open_services"` 快捷跳转标识，并新增 `409 ARC_JOB_RUNNING` 防重入提示。
- **主工作台入口**（`packages/studio/src/pages/Dashboard.tsx`）：
  - 新增主按钮「用 Arc 写下一章（提案确认）」（`data-testid="arc-write-next-btn"`），触发后进入管线区、静默刷新并配合 5s 自动同步展示提案供作者确认/拒绝；503 无模型配置时告警条直接附带「前往模型配置」跳转按钮。
  - 完整保留原有上游按钮「直接写下一章（上游）」（`data-testid="upstream-write-next-btn"`），两者视觉与提示文案区分清晰，不破坏上游链路。
- **待联调点**：待 Claude 后端合并 `POST /api/v1/books/:id/arc/chapters/write-next` 路由与返回体（确认同步 200 vs 异步 202 字段、以及并发锁错误码 `ARC_JOB_RUNNING`）。


---

## 阶段 L 前端：评测 / RSI 晋级门面板

- **新增客户端与单测**（`packages/studio/src/lib/arc-eval-api.ts`、`arc-eval-api.test.ts`）：
  - 完整对接 `EVAL_PANEL_PLAN.md` 契约端点：`POST /arc/eval/run`、`GET /arc/eval/history`、`GET /arc/eval/runs/:runId`、`GET /arc/eval/regressions`、`GET /arc/eval/rsi`、`POST /arc/eval/rsi/evaluate`。
  - 实现 `describeJudgeMode` 显式区分 `none`（仅确定性断言）/ `fake`（替身 Judge · 非 LLM）/ `llm`（LLM 语义 Judge），以及 `formatEvalError` 精准提示 `501 ARC_JUDGE_NOT_IMPLEMENTED`、`ARC_PATCH_LOCKED`、`ARC_PATCH_INVALID`。
- **新增面板与导航**（`packages/studio/src/pages/ArcEvalPage.tsx`、`use-hash-route.ts`、`App.tsx`、`Sidebar.tsx`）：
  - 独立二级页面 `#/arc-eval`，侧边栏「工具」区新增「评测与 RSI」胶囊入口；
  - 完整落地四区块：顶部评测触发与 Judge 状态诚实标注（LLM Judge 置灰标注未实现）、用例明细与历史记录、回归集守卫、RSI 白名单补丁试跑与作者确认应用；
  - 保持 Liquid Glass 功能层（浮动导航/顶栏）与 `.arc-surface-card` 内容层标准材质及可访问性不变。


---

## 阶段 N 前端：SSE 客户端与断线自动回退轮询

- **新增 Arc SSE 订阅模块**（`packages/studio/src/lib/arc-sse.ts`、`arc-sse.test.ts`）：
  - `subscribeArcEvents` 封装 `EventSource` 订阅（支持具名事件 `arc:job:updated` / `arc:proposal:updated` / `arc:truth:updated` / `arc:eval:updated` / `arc:change` / `write:*` 与 unnamed `message` JSON 帧），并通过 `isArcEventForBook` 按 `activeBookId` 精准过滤。
  - 在 `packages/studio/src/hooks/use-sse.ts` 同步补充 `STUDIO_SSE_EVENTS` 的 `arc:*` 事件名。
- **断线自动回退轮询**（`packages/studio/src/lib/arc-polling.ts`、`Dashboard.tsx`）：
  - `deriveArcPollIntervalMs` 新增 `sseConnected` 参数：SSE 连接时暂停 5s 定时轮询、仅靠推送即时无闪烁刷新；SSE 断线或不可用时自动无缝回退 5s 定时轮询，且页面切后台（`visibilitychange`）仍暂停连接与轮询。
  - 顶部状态徽章带 `aria-live="polite"` 明确区分「SSE 实时同步」与「断线回退 · 5s 轮询」。

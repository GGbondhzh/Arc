# 上游 Runner 接入 Arc 作者确认关卡摸底与实施计划（阶段 H）

> **性质**：架构摸底与实施计划（只读参考 `~/Arc`，不改代码）
> **核心参考源（只读）**：
> - `packages/core/src/pipeline/runner.ts`（`writeNextChapter` / `writeChapters` / `_writeNextChapterLocked`）
> - `packages/core/src/pipeline/chapter-persistence.ts`（`persistChapterArtifacts`）
> - `packages/studio/src/api/server.ts`（`POST /api/v1/books/:id/write-next`，L3344–3384）
> - `packages/core/src/arc/{chapter-job,proposal,truth}.ts`、`packages/studio/src/api/arc-routes.ts`

---

## 1. 上游写章链路现状与落盘点

### 1.1 调用链路
1. **Studio 触发入口**：`packages/studio/src/api/server.ts:3344`
   - `POST /api/v1/books/:id/write-next` 广播 `write:start` → 创建 `PipelineRunner` 与 `createWriteChaptersTool` → 通过 `executeExplicitCapabilityTool(..., { chapterCount: 1 })` 异步调用 `runner.writeChapters(bookId, 1, ...)` → `_writeNextChapterLocked(...)`。
   - 完成后广播 `write:complete`，HTTP 入口本身立即返回 `{ status: "writing", bookId }`。
2. **Runner 核心执行流**：`packages/core/src/pipeline/runner.ts`
   - `acquireBookLock(bookId)`（L1262 / L1286）加书级互斥锁。
   - `writer.writeChapter(...)`（L1431）生成章节初稿。
   - 审查与修订循环产出 `reviewResult`（`finalContent`, `finalWordCount`, `auditResult`）。
   - `buildPersistenceOutput(...)`（L1469）+ `validateChapterTruthPersistence(...)`（L1494）组装最终章节内容与 Markdown 真相投影（`current_state.md`、`pending_hooks.md`、`chapter_summaries.md` 等）。
   - **唯一不可逆落盘汇总点**（L1535–1547）：
     - 调用 `persistChapterArtifacts(...)`（`packages/core/src/pipeline/chapter-persistence.ts`），内部执行 `writer.saveChapter(bookDir, persistenceOutput, pipelineLang, updatedIndex)`，一次性将**章节正文、真相文件、`chapters.json` 索引**全部直接落盘，随后 `markBookActiveIfNeeded` 与 `draftCandidate.complete()`。
   - **关键发现**：在 `L1535 persistChapterArtifacts` 之前，章节文件与真相文件均未被修改；但一旦走完 L1535，没有作者确认关卡就直接落盘且无原子撤销快照。

### 1.2 与现有流程测试的冲突点
- **直接落盘契约**：上游测试（如 `packages/core/src/__tests__/projection-replay.flow.test.ts`）以及 CLI、Daemon 定时写作均假定 `writeNextChapter()` / `writeChapters()` 返回 `ChapterPipelineResult` 时章节与 `chapters.json` 已落盘。
- **多章连续范围校验**：`writeChapters(bookId, chapterCount)` 依赖每写完一章 `getNextChapterNumber(bookId)` 自动递增（L1293–1320）；若单章中途停在提案未落盘，连续批写 `chapterCount > 1` 会立即产生语义冲突。
- **结论**：**绝不能改变 `PipelineRunner.writeNextChapter()` 的默认直接落盘行为**，否则会导致既有流程测试与自动化写作链路大面积退化。

---

## 2. 两种接入方案对比

| 维度 | 方案 A：Studio 入口按书目路由走 Arc 管线（`runChapterJob`） | 方案 B：`PipelineRunner` 内加可选 `proposalGate` 开关 |
|---|---|---|
| **插入位置** | Studio API 层（新增 `POST /arc/chapters/write-next`，并在 `/books/:id/write-next` 对已启用 Arc 的书目分流至 `arc.runChapterJob`） | `runner.ts:1535` `persistChapterArtifacts` 之前，加 `if (config.proposalGate)` 挂起分支 |
| **对上游 Runner 侵入度** | **零侵入**（完全不改 2200 行 `runner.ts`） | 中高侵入（需拆分 `persistenceOutput` 序列化与延迟回放） |
| **现有流程测试兼容性** | **100% 零回归**（老书目/CLI/Daemon/flow tests 全走原路径） | 需保证默认 `false`，且任何 `runner` 内部重构都要同步维护提案分支 |
| **Arc 核心能力复用度** | **100% 复用**：结构化 `StoryTruth`、4 维确定性审计、`ProposalStore` 快照与 `ARC_HUMAN_EDITED` 撤销保护、`ChapterTracer` 预算硬熔断、前端工作台无缝联动 | **难以复用**：老 runner 产出的是 Markdown 投影而非 `TruthOp[]`，无法跑 `auditPersona`/`auditTimeline` 确定性断言，也无法生成精细 `truthDiffPreview` |
| **多章批写冲突** | 天然避免（Arc `runChapterJob` 以单章为单位推进至 `await_author`） | 需单独禁止 `proposalGate && chapterCount > 1` |
| **局限性** | 仅对已初始化 `<bookDir>/arc/truth/story_truth.json` 的书目生效（传统书目需先初始化 Arc 真相） | 可直接覆盖传统 Markdown 书目，但状态一致性远弱于 Arc |

### 推荐结论：**采用方案 A（Studio 入口分流至 Arc 管线）**
- 最小侵入、零破坏现有测试，且能把 Arc 已落地的提案状态机、4 维确定性审计、预算熔断、人工编辑撤销保护一次性全部用起来。
- 对尚未初始化 `story_truth.json` 的传统书目，保持原 `PipelineRunner` 行为不变，并在 UI 提供「初始化 Arc 真相」引导（而非强行在老 runner 里硬塞第二套提案格式）。

---

## 3. 推荐方案的实施步骤拆分（每步可独立提交 / 可回滚）

| 步骤 | 改动文件 | 具体内容 | 回滚方式 |
|---|---|---|---|
| **Step 1：新增显式 Arc 写章端点** | `packages/studio/src/api/arc-routes.ts` + 路由单测 | 新增 `POST /api/v1/books/:id/arc/chapters/write-next`：读取 `truth.lastCommittedChapter + 1`（或接收指定 `chapter`），从 `deps.arcModel(bookId)` 获取模型（无模型返 `503 ARC_MODEL_UNAVAILABLE`），调用 `arc.runChapterJob(...)` 跑到 `await_author`（或 `halted`）返回 `{ job, proposal }`。完全不碰旧 `/write-next`。 | 直接删除该路由即可 |
| **Step 2：旧 `/write-next` 按 Arc 真相存在性分流** | `packages/studio/src/api/server.ts` + 集成测试 | 在 `POST /api/v1/books/:id/write-next` 入口判断：若环境变量 `ARC_WRITE_NEXT_GATE !== "0"` 且 `<bookDir>/arc/truth/story_truth.json` 存在（或 body 显式 `mode: "arc"`），转交 `runChapterJob`（广播 `write:start` / `write:complete` 保持前端兼容）；否则走原 `PipelineRunner`。 | 设 `ARC_WRITE_NEXT_GATE=0` 或回退单处 if 分支 |
| **Step 3：前端「写下一章」直连 Arc 端点** | `packages/studio/src/lib/arc-api.ts` + `packages/studio/src/pages/Dashboard.tsx` | 新增 `triggerArcWriteNext(bookId, options?)`；在 `Dashboard.tsx` 中，当 `isArcLive` 时点击「写下一章」直接调用 `POST /arc/chapters/write-next`，遇到 `503 ARC_MODEL_UNAVAILABLE` / `429 ARC_BUDGET_EXCEEDED` 用 `formatArcErrorForAuthor` 显式提示，成功到达 `await_author` 后立即无闪烁刷新工作台。 | 还原前端按钮回调至旧 `/write-next` |
| **Step 4：并发锁与防重入保护** | `packages/studio/src/api/arc-routes.ts` | 复用到 `state.acquireBookLock(bookId)` 或进程内 per-book 运行锁，防止同一本书同时并发触发两次 `write-next` 写入冲突的 `job` / `proposal`。 | 独立 commit，可单独回滚 |
| **Step 5：端到端验收测试** | `packages/studio/src/__tests__/arc-write-gate.flow.test.ts` | 使用 `ScriptedArcModel` 跑通完整闭环测试（见第 4 节验收清单）。 | 独立测试文件 |

---

## 4. 风险清单与验收标准

### 4.1 主要风险与缓解
1. **长耗时 HTTP 超时**：真实模型起草 + 审计 + 修订可能耗时 30–120 秒。
   - **缓解**：`POST /arc/chapters/write-next` 建议支持异步触发（立即返回 `202 Accepted { status: "running", chapter }`），由阶段 G 已落地的 Dashboard `5s` 自动轮询持续拉取 `/arc/pipeline` 与 `/arc/proposals` 展示实时进度；测试模式可传 `?sync=true` 等待完成。
2. **模型未配置时的用户体验**：无 API Key 时触发写章返回 `503 ARC_MODEL_UNAVAILABLE`。
   - **缓解**：阶段 F 已在前端 `formatArcErrorForAuthor` 中补齐 `ARC_MODEL_UNAVAILABLE` 中文指引，直接提示前往「模型配置」。
3. **书级并发写入**：作者连续双击「写下一章」或在轮询期间重复点击。
   - **缓解**：Step 4 加书级互斥锁，重复请求返回 `409 ARC_JOB_RUNNING`；前端在请求中禁用按钮。

### 4.2 验收标准（必须全部通过）
1. **现有测试零退化**：`packages/core` 与 `packages/studio` 既有 `test` / `test:flows`（含 `projection-replay.flow.test.ts`）100% 通过。
2. **确认前绝不落盘**：调用 `POST /arc/chapters/write-next` 后，提案停留在 `awaiting_author`，断言磁盘 `<bookDir>/arc/chapters/XXXX.md` 不存在且 `story_truth.json` 的 `revision` 未递增。
3. **确认后原子落盘**：调用 `POST /arc/proposals/:id/approve` 后，章节文件落盘、`story_truth.json` 的 `revision + 1`、`ChapterJob` 变为 `done`。
4. **撤销保护生效**：落盘后直接修改章节文件，调用 `POST /arc/proposals/:id/undo` 必须返回 `409 ARC_HUMAN_EDITED` 且保留人工编辑内容。

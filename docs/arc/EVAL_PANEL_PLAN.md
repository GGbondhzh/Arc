# Arc 评测与 RSI 晋级门面板计划（阶段 K 摸底）

> **性质**：设计 & 实施计划文档（只读参考 `~/Arc`，不改代码）
> **核心参考源（只读）**：
> - `packages/core/src/arc/eval/{cases,consistency,rsi}.ts`
> - `packages/cli/src/commands/arc.ts`（`arc eval` 命令）
> - `package.json`（`"arc:eval": "node packages/cli/dist/index.js arc eval --fake-judge"`）

---

## 1. Core 现状摸底

| 模块 | 源文件与符号 | 现状与缺口 |
|---|---|---|
| 内置一致性评测集 | `eval/cases.ts` (`consistencyCases()`, 13 条 `ConsistencyCase`) | 覆盖 `clean`、知识泄漏（文本/声明/同章习得）、凭空物品/同章获得、时间线倒退/闪回、伏笔遗忘/回收、禁用词、过期引用、非法真相操作 |
| 两层评测引擎 | `eval/consistency.ts` (`runConsistencyEval`) | Layer 1 确定性断言（`actualCodes === expectedCodes`）；Layer 2 可选 `ArcJudge`。**当前只有 `fakeJudge`（`name: "fake-verdict-judge"`），真实 LLM Judge 尚未实现** |
| 回归集文件 | `eval/consistency.ts` (`loadRegressionSet`, `recordRegressions`) | 格式 `{ cases: ConsistencyCase[] }`，按 `id` 去重追加失败样本；目前由 CLI `--regression <path>` 传入，**缺少项目级默认路径与评测历史持久化** |
| RSI 晋级门 | `eval/rsi.ts` (`ArcTunableConfig`, `ArcPatch`, `applyPatch`, `evaluatePatch`) | 仅允许修改白名单 7 个字段（`audit.hookGraceChapters`, `audit.checks.{persona,hook,timeline,style}`, `retrieval.settingSearchLimit`, `prompt.promptSuffix`）；触碰锁定面抛 `ARC_PATCH_LOCKED`。晋级条件：在 `evalSet ∪ regressionSet` 上零回归且总通过数不降。**目前尚无配置与晋级历史落盘** |
| CLI 输出 | `cli/src/commands/arc.ts:31-56` | `--json` 输出 `{ total, passed, failed, regressionAdded }`；文本模式逐行输出 `PASS/FAIL id expected=[...] actual=[...]` |

---

## 2. 后端端点与存储设计

评测与 RSI 调优作用于项目级规则与提示词面，建议挂载在项目级命名空间 `/api/v1/arc/eval/...`，默认持久化目录为 `<projectRoot>/.inkos/arc-eval/`：
- `regression.json`：项目回归集（`{ cases: ConsistencyCase[] }`）
- `runs.json`（或 `runs/<runId>.json`）：评测运行历史列表
- `rsi-state.json`：当前生效的 `ArcTunableConfig` + 最近 `PromotionDecision[]` 历史

### 端点清单

| 方法与路径 | 请求 | 响应核心字段 | 说明 |
|---|---|---|---|
| `POST /api/v1/arc/eval/run` | `{ includeRegression?: boolean, judgeMode?: "none" \| "fake" \| "llm" }` | `{ runId, at, judgeMode, judgeName, run: EvalRun, regressionAdded: string[] }` | 触发一次评测并写入历史；若 `judgeMode === "llm"` 且真实 Judge 未实现，返回 `501 ARC_JUDGE_NOT_IMPLEMENTED`（绝不用 `fakeJudge` 冒充） |
| `GET /api/v1/arc/eval/history` | `?limit=20` | `{ runs: Array<{ runId, at, judgeMode, judgeName, total, passed, failed, regressionAdded }> }` | 返回历次评测摘要供趋势与切换检视 |
| `GET /api/v1/arc/eval/runs/:runId` | — | `{ runId, at, judgeMode, judgeName, run: EvalRun, regressionAdded }` | 查看某次评测的完整 `CaseResult[]` 明细 |
| `GET /api/v1/arc/eval/regressions` | — | `{ path, count, cases: Array<{ id, description, expectedCodes, chapter }> }` | 展示回归集样本清单（脱敏/轻量化，不含大段冗余） |
| `GET /api/v1/arc/eval/rsi` | — | `{ activeConfig: ArcTunableConfig, editableFields: string[], lockedSurfaces: string[], decisions: PromotionDecisionRecord[] }` | 获取当前可调参数、锁定红线说明与晋级门历史 |
| `POST /api/v1/arc/eval/rsi/evaluate` | `{ patch: ArcPatch, judgeMode?: "none" \| "fake", applyIfPromoted?: boolean }` | `{ decision: PromotionDecision, applied: boolean, judgeMode, judgeName }` | 试跑 `evaluatePatch`；仅当 `promoted === true && applyIfPromoted === true` 时写入 `activeConfig`（遵循作者最终决策） |

---

## 3. 前端面板布局与工作台关系

### 3.1 与主工作台的关系
- **独立二级路由页面**（`#/arc-eval`），在左侧浮动 Liquid Glass 侧边栏「工具」区新增「评测与 RSI」胶囊入口，并在 Dashboard 审计栏右上角提供轻量跳转链接。
- **不挤占作者日常写作主工作台**：主工作台继续专注「真相 / 管线 / 审计 / 提案」四大创作一等公民；评测与 RSI 属于引擎质量与参数调优视角，独立成页更清晰。
- **材质规范**：沿用 Apple HIG Liquid Glass 分层——仅导航/顶栏用玻璃，评测表格、回归集卡片、RSI 晋级门均用 `.arc-surface-card` 标准不透明表面。

### 3.2 页面四区块布局
1. **顶部概览与触发栏**：
   - 展示最新通过率（`passed / total`）、回归集样本数、当前生效 Judge 模式徽标；
   - 提供「运行确定性评测」与「运行评测（含替身 Judge）」操作按钮（以及置灰标注「未实现」的 LLM Judge 选项）。
2. **评测用例明细与历史记录（双栏 8+4）**：
   - 左栏：用例列表（`PASS` / `FAIL` 徽章、`id`、`description`、`expectedCodes` vs `actualCodes`、以及可选的 `judge.score / rationale`）；支持按「仅看失败」筛选。
   - 右栏：历次运行历史时间线（点击可回看任意一次 `runId` 的明细与新增回归样本）。
3. **回归集守卫区**：
   - 展示所有已沉淀的回归样本（`id`、`description`、`expectedCodes`），明确标注「所有 RSI 补丁必须通过 evalSet ∪ regressionSet 零回归」。
4. **RSI 晋级门区**：
   - 展示当前 `ArcTunableConfig` 可调参数（7 个白名单字段）与明确标红/加锁的**不可调红线**（断言代码、真相 Schema、落盘路径）。
   - 提供候选补丁试跑表单（选择白名单字段、填写新值与 `rationale`），试跑后清晰展示 `baseline → candidate` 通过数对比、`regressions[]` 拦截列表、`promoted` 结论，并在 `promoted === true` 时由作者手动点击「确认应用配置」。

---

## 4. Judge 未实现时的诚实标注规范

严格遵守「不伪造、不冒充」原则：
- 后端每次评测结果必带 `judgeMode: "none" | "fake" | "llm"` 与 `judgeName: string | null`。
- **LLM Judge 未实现阶段**：
  - 前端 Judge 选择器将「LLM 语义 Judge」设为禁用态并明确标注 **「尚未实现 · 待接入模型」**；
  - 若运行 `fakeJudge`（对应 CLI `--fake-judge`），顶部与每条用例结果均显式展示 **`替身 Judge（fake-verdict-judge · 确定性校验，非 LLM）`** 徽章，避免被误解为真实大模型评审；
  - 若未启用 Judge，显式标注 **`仅确定性断言层（无 Judge）`**。

---

## 5. 实施步骤拆分（每步可独立提交，方便额度接力）

| 步骤 | 改动范围 | 产出与验收标准 | 可独立提交 |
|---|---|---|---|
| **Step 1** | `packages/core/src/arc/eval/store.ts` + 单测 | 实现评测历史读写、默认回归集路径与 `ArcTunableConfig` / `PromotionDecision` 持久化（原子写入） | 是 |
| **Step 2** | `packages/studio/src/api/arc-eval-routes.ts` + `server.ts` + 路由单测 | 落地 6 个 `/api/v1/arc/eval/*` 端点，含 `judgeMode` 显式区分与 `501 ARC_JUDGE_NOT_IMPLEMENTED` | 是 |
| **Step 3** | `packages/studio/src/lib/arc-eval-api.ts` + Mock Fetch 单测 | 前端 API Client、类型定义与 Judge 未实现/锁定面错误处理单测 | 是 |
| **Step 4** | `packages/studio/src/pages/ArcEvalPage.tsx` + `use-hash-route.ts` + `App.tsx` + `Sidebar.tsx` | 落地四区块评测/RSI 面板、显式 Judge 状态徽标与侧边栏入口，截图验证宽窄屏 | 是 |
| **Step 5** | `packages/core/src/arc/eval/llm-judge.ts`（后续） | 复用 `MODEL_ADAPTER_PLAN.md` 的模型解析与脱敏机制接入真实 `ArcJudge`，解锁 `judgeMode: "llm"` | 是 |

# Arc 真实模型适配器实施计划（阶段 E 摸底）

> **性质**：设计 & 实施计划文档（只读摸底 `~/Arc` 上游 LLM 层与 Arc 核心，暂不改动代码）
> **核心参考源（只读）**：
> - 上游 LLM 层：`packages/core/src/llm/{provider,service-resolver,secrets,api-format}.ts`、`packages/core/src/models/project.ts`
> - Arc 核心与路由：`packages/core/src/arc/{model,chapter-job,audit,truth,trace}.ts`、`packages/studio/src/api/{arc-routes,server}.ts`

---

## 1. 现状摸底：上游调用入口 vs Arc 模型端口

### 1.1 上游已有模型调用入口与配置来源
InkOS 上游已有一套成熟的多服务商 LLM 传输层，无需另起炉灶：

| 层次 | 文件与符号 | 职责与数据结构（仅字段结构） |
|---|---|---|
| 项目模型配置 | `packages/core/src/models/project.ts` (`LLMConfigSchema`) | 来自 `inkos.json` 的 `llm` 字段：`provider`, `service`, `configSource` (`"env" \| "studio"`), `baseUrl`, `apiKey`, `model`, `defaultModel`, `services[]`, `proxyUrl`, `temperature`, `thinkingBudget`, `apiFormat`, `stream`, `headers`, `extra` |
| 密钥解析 | `packages/core/src/llm/secrets.ts` (`getServiceApiKey(projectRoot, service)`) | 1) 读取 `<projectRoot>/.inkos/secrets.json`（结构 `{ services: Record<string, { apiKey: string }> }`）；2) 回退环境变量 `<SERVICE>_API_KEY`；3) 本地免密端点（如 Ollama）由 `isApiKeyOptionalForEndpoint()` 放行空 key |
| 服务商与模型解析 | `packages/core/src/llm/service-resolver.ts` (`resolveServiceModel`) | 将 `service + modelId + projectRoot` 解析为 `ResolvedModel { model, apiKey, writingTemperature, ... }`；缺密钥时抛出 `ServiceApiKeyNotFoundError(service)` |
| 统一调用客户端 | `packages/core/src/llm/provider.ts` (`createLLMClient`, `chatCompletion`, `withLLMModel`) | 封装 `@mariozechner/pi-ai`、瞬态 429/502/503 重试（`withTransientLLMRetry`）、流超时监控（`LLMRequestTimeoutError` / `LLMStreamInactivityError`）、`<think>` 剥离；返回 `LLMResponse { content: string, usage: { promptTokens, completionTokens, totalTokens } }` |

### 1.2 为何 Studio `/resume` 当前返回 `503 ARC_MODEL_UNAVAILABLE`
- `packages/studio/src/api/arc-routes.ts`（第 19–20、185–186 行）定义了可选依赖 `arcModel?: (bookId: string) => arc.ArcModel | undefined`；调用 `POST /api/v1/books/:id/arc/chapters/:chapter/resume` 时，若 `deps.arcModel?.(bookId)` 返回 `undefined`，即抛出 `ArcError("ARC_MODEL_UNAVAILABLE", ...)` 并映射为 HTTP `503`。
- `packages/studio/src/api/server.ts`（第 4188 行）当前仅在测试 `overrides.arcModel` 传入时提供模型，生产服务未挂载默认适配器工厂，因此默认返回 `503`。

### 1.3 Arc 核心需要什么能力
1. **`ArcModel` 端口**（`packages/core/src/arc/model.ts`）：
   - `outline(ctx: ArcModelContext): Promise<ModelResult<string>>`：基于 `ctx.truth`、`ctx.style`、`ctx.citations`、`ctx.promptSuffix` 生成本章大纲文本。
   - `draft(ctx: ArcModelContext, outline: string): Promise<ModelResult<ChapterDraft>>`：生成章节正文并产出结构化 `ChapterDraft { chapter, title, text, ops: TruthOp[], claims: DraftClaims, citations: SettingCitation[] }`。
   - `revise(ctx: ArcModelContext, draft: ChapterDraft, issues: ReadonlyArray<AuditIssue>): Promise<ModelResult<ChapterDraft>>`：根据阻断审计问题定向修订正文并重新产出结构化 `ChapterDraft`。
2. **可选 `SemanticReviewer`（Judge）**（`packages/core/src/arc/audit.ts`）：
   - `(draft: ChapterDraft, truth: StoryTruth) => Promise<ReadonlyArray<Omit<AuditIssue, "source">>>`
   - 仅运行在确定性断言（`auditDraftDeterministic`）之后，只可**追加**语义级问题，不能推翻确定性拦截；失败时 `runAudit` 通过 `Promise.allSettled` 自动降级为 `minor` 级 `reviewer_unavailable`，永不崩掉管线。

### 1.4 最省事且最稳妥的对接方式：正文与结构化抽取分离
- **避免单次大 JSON 包长正文**：3000–5000 字中文小说塞进单个 JSON 字符串极易出现未转义引号或截断，重试成本高。
- **推荐两步法（`draft` / `revise` 内部）**：
  1. **Step A（自由文本生成）**：用 `chatCompletion` 按写作温度生成 Markdown 正文（首行 `# 标题`，其余为正文），稳定且可复用上游 `writingTemperature`。
  2. **Step B（结构化事实/操作抽取）**：用低温度（`temperature: 0`）调用 `chatCompletion`，输入刚生成的正文 + `StoryTruth` 实体 ID 索引，仅抽取紧凑 JSON：
     ```json
     {
       "ops": [],
       "claims": { "reveals": [], "itemUses": [] },
       "citations": []
     }
     ```
     用 `TruthOpSchema` 与 `DraftClaims` / `SettingCitation` Zod Schema 严格校验；若 JSON 解析或 Schema 校验失败，附带 Zod 错误信息做**最多 1 次**格式修复重试，仍失败则抛出 `ARC_MODEL_OUTPUT_INVALID`。
  3. **Usage 合并**：Step A 与 Step B 的 `usage` 累加为单个 `TokenUsage` 返回给 `chapter-job.ts`。
- **`outline`**：单次 `chatCompletion` 即可，返回纯文本大纲与 `usage`。
- **`SemanticReviewer`（Judge）**：作为独立工厂 `createInkOSJudgeReviewer`，低温度输出 `AuditIssue[]` JSON 并经 Zod 校验；可选提供 `onUsage?: (usage: TokenUsage) => void` 回调以便后续纳入 `ChapterTracer`。

---

## 2. 适配器详细设计

### 2.1 模块位置与依赖注入
新增 `packages/core/src/arc/llm-adapter.ts`，对外暴露：
- `type ArcTextCompleter = (messages: ReadonlyArray<LLMMessage>, options?: { temperature?: number; maxTokens?: number; signal?: AbortSignal }) => Promise<LLMResponse>`
  - 默认实现直接薄封装 `chatCompletion(client, model, messages, options)`；单测可直接注入内存 mock 函数，零网络依赖。
- `createInkOSArcModel(deps: { complete: ArcTextCompleter; extractComplete?: ArcTextCompleter; writingTemperature?: number }): ArcModel`
  - 允许写作与抽取/Judge 复用同一客户端，或通过 `withLLMModel(client, fastModel)` 为抽取/Judge 指定更轻量的模型。
- `resolveArcModelForProject(projectRoot: string): Promise<ArcModel | undefined>`
  - 复用 `loadProjectConfig(projectRoot)`：
    - 若项目未配置有效 `llm` 或 `resolveServiceModel` 抛出 `ServiceApiKeyNotFoundError`，返回 `undefined`（不抛 500），让 Studio `/resume` 自然保持 `503 ARC_MODEL_UNAVAILABLE`。
    - 若配置完整（含免密本地 Ollama），构造 `createLLMClient(resolvedConfig)` 并返回 `createInkOSArcModel(...)`。

### 2.2 Token 用量回填 Trace 与预算熔断
1. **字段映射**：
   ```ts
   const toArcUsage = (u: LLMResponse["usage"]): TokenUsage => ({
     input: u.promptTokens,
     output: u.completionTokens,
   });
   ```
   两步调用（正文 + 抽取）将 `input` / `output` 相加后通过 `ModelResult.usage` 返回。
2. **与 `ChapterTracer` 硬熔断联动**：
   - `chapter-job.ts` 在 `outline`、`draft`、`revise` 每次调用返回后立即执行 `tracer.model(stage, r.usage)`。
   - 一旦累计 `tokens.total > budget.maxTokens`，`ChapterTracer.model()` 立即记录 `budgetExceeded = true` 并抛出 `ArcBudgetExceeded`。
   - `chapter-job.ts` 捕获后写入 `job.status = "halted"` 与 `lastError = { code: "ARC_BUDGET_EXCEEDED", message }`，持久化断点；作者在 UI 点击「提高预算并续跑」调用 `/resume` 后从上次持久化阶段继续。
3. **抽取前预算早停（可选增强）**：在 `draft`/`revise` 的 Step A 完成后，若 `ctx` 可感知剩余预算（或通过回调检查），已超限则直接跳过 Step B 避免多花一次抽取调用。

### 2.3 错误与限流映射到 Arc 错误码

| 上游异常 / 场景 | 映射的 ArcError Code | 建议 HTTP | 处理行为 |
|---|---|---:|---|
| `ServiceApiKeyNotFoundError` / 未配置模型 | `ARC_MODEL_UNAVAILABLE` | `503` | Studio `/resume` 返回 503，UI 提示去「模型配置」配置服务商 |
| 上游重试耗尽后仍 HTTP 429 / Rate Limit | `ARC_MODEL_RATE_LIMITED` | `429` | 需在 `arc-routes.ts` 的 `STATUS_BY_CODE` 补充映射；保留 job 阶段可稍后重试，不刷请求 |
| `LLMRequestTimeoutError` / `LLMStreamInactivityError` | `ARC_MODEL_TIMEOUT` | `504` | 记录 `lastError`，允许从当前持久化阶段续跑 |
| `ContextWindowExceededError` | `ARC_CONTEXT_EXCEEDED` | `422` | 提示上下文超窗，引导缩减引用条数或切换大窗口模型 |
| 抽取 JSON 语法或 Zod 校验（重试 1 次后仍）失败 | `ARC_MODEL_OUTPUT_INVALID` | `502` | 记录脱敏后的校验摘要，不污染真相文件与提案 |
| `PartialResponseError` / 其他网络错误 | `ARC_STAGE_FAILED` | `502` | 保留阶段断点，不落盘任何半成品 |

### 2.4 密钥安全红线（绝不进日志 / Trace / 错误响应）
- 适配器与错误包装器**禁止**引用或序列化 `LLMClient._apiKey`、`ResolvedModel.apiKey`、`headers.Authorization`、`secrets.json` 路径内容。
- 统一实现 `redactSecretLikeText(msg: string): string`：在构造 `ArcError.message` 和写入 `job.lastError` / `tracer.event` 前，自动将 `Bearer <token>`、`sk-[A-Za-z0-9_-]+`、`api[_-]?key[=:]\S+` 替换为 `[REDACTED]`。
- `ChapterTrace.events` 只记录 `{ service, model, input, output, durationMs, errorCode }`，不记录完整请求头或原始密钥。

---

## 3. 测试策略

### 3.1 纯 Mock 单元测试（无需 API Key，CI 默认全跑）
新增 `packages/core/src/arc/__tests__/llm-adapter.test.ts`：
1. **正常链路**：Mock `complete` 依次返回大纲、正文 Markdown、合法抽取 JSON → 验证 `outline` / `draft` / `revise` 返回值结构、两步 `TokenUsage` 累加准确。
2. **结构化抽取自修复与拦截**：
   - 第 1 次抽取返回带 Markdown 代码围栏或轻微格式错误 JSON、第 2 次返回合法 JSON → 验证自动修复成功且两次抽取 token 均计入 `usage`。
   - 连续两次返回非法 `TruthOp` → 抛出 `ARC_MODEL_OUTPUT_INVALID`。
3. **错误与限流映射**：Mock 抛出 429、超时、`ContextWindowExceededError` → 精确映射为 `ARC_MODEL_RATE_LIMITED` / `ARC_MODEL_TIMEOUT` / `ARC_CONTEXT_EXCEEDED`。
4. **脱敏红线断言**：Mock 异常 message 故意夹带 `Bearer sk-test-secret-12345` → 断言抛出的 `ArcError.message` 与持久化后的 `ChapterJob` / `ChapterTrace` 中均不包含 `sk-test-secret-12345`。
5. **与 `runChapterJob` 集成**：配合低 `ChapterBudget` 验证真实熔断落盘 `status: "halted"`，提高预算后 `resumeHalted: true` 跑通至 `await_author`。

### 3.2 无密钥行为验证（Studio API 单测）
- 在 `packages/studio/src/api/` 的 Arc 路由测试中，针对无 `secrets.json` 且无环境变量的临时 `projectRoot` 调用 `POST /api/v1/books/:id/arc/chapters/1/resume`：
  - 必须稳定返回 HTTP `503` + `{ error: { code: "ARC_MODEL_UNAVAILABLE", message: ... } }`；
  - 响应中不泄漏本机文件路径或环境变量名以外的敏感信息。

### 3.3 本地有密钥冒烟步骤（仅由用户在本地配置，绝不索要密钥）
1. 用户自行在 Studio「模型配置」页配置任意服务商（或本地设置对应环境变量 / Ollama）。
2. 在独立测试目录运行 `inkos arc demo` 初始化最小书目与真相文件，故意给极小预算（如 `maxTokens: 200`）触发 `halted`。
3. 在 Studio UI 打开该书工作台，验证管线显示「预算熔断」，点击「提高预算并续跑」调用 `/resume`。
4. 验证章节推进至「待作者决策（`await_author`）」，检查审计结果与 diff，点击「确认」落盘，确认 `story_truth.json` 与 `arc/chapters/0001.md` 生成且 `trace` 记录了真实 token 消耗。

---

## 4. 实施步骤拆分（每步可独立提交，便于额度接力）

| 步骤 | 改动范围 | 产出与验收标准 | 可独立提交 |
|---|---|---|---|
| **Step 1** | `packages/core/src/arc/llm-adapter.ts` + `packages/core/src/arc/__tests__/llm-adapter.test.ts` | 实现 `createInkOSArcModel`（`outline` + 两步 `draft`/`revise` + Zod 校验与 1 次自修复 + `usage` 累加）及纯 Mock 单测全绿 | 是 |
| **Step 2** | `packages/core/src/arc/llm-adapter.ts` + `packages/core/src/arc/index.ts` | 补齐 `resolveArcModelForProject`、错误码映射（429/timeout/context/output_invalid）与 `redactSecretLikeText` 脱敏守卫 + 单测 | 是 |
| **Step 3** | `packages/core/src/arc/llm-adapter.ts`（或 `judge-adapter.ts`）+ 单测 | 实现可选 `createInkOSJudgeReviewer`（实现 `SemanticReviewer` 接口）并验证异常降级不阻断确定性审计 | 是 |
| **Step 4** | `packages/studio/src/api/server.ts` + `packages/studio/src/api/arc-routes.ts` + 路由单测 | 生产 `registerArcRoutes` 接入默认 `arcModel` 工厂（无密钥优雅回退 `503 ARC_MODEL_UNAVAILABLE`），补齐 `STATUS_BY_CODE` 新错误码 | 是 |
| **Step 5** | 前端 `packages/studio/src/lib/arc-api.ts`（如新增 `ARC_MODEL_UNAVAILABLE` / `ARC_MODEL_RATE_LIMITED` 友好中文文案）+ 本地冒烟 | 合并 `arc/core` 与 `arc/ui-liquid-glass` 后完成端到端验收 | 是 |

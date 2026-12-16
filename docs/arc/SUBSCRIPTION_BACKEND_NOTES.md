# Arc 套餐额度无头后端摸底：`agy`（Antigravity CLI）

> **结论先行**：**可行（推荐作为无 API Key 时的备选 / 接力模型后端）**。
> 本机已安装 `agy` v1.5.31（`/Users/hzh/.local/bin/agy`），子进程可直接继承本机登录态，支持 `--print` 非交互单轮执行、`--output-format json`、`--json-schema` 与精确 `usage` token 回传，可直接薄封装为 Arc 的 `ArcTextCompleter`（零改动 `chapter-job` / `llm-adapter` 核心逻辑）。
> **注意**：本次实测仅执行了 1 次极短生成（`"Reply with exactly OK"`），未读取或输出任何密钥文件。

---

## 1. 本机 CLI 能力与无头调用参数

- **可执行路径与版本**：`/Users/hzh/.local/bin/agy`（`1.5.31`）
- **核心非交互参数**（来自 `agy --help` 实测）：
  - `-p` / `--print`：非交互运行单次提示并输出结果后退出；
  - `--model <id>`：指定模型；
  - `--effort <level>`：推理深度（`none | low | medium | high | xhigh | max`）；
  - `--output-format <fmt>`：支持 `text`、`json`、`stream-json`；
  - `--json-schema <schema|path>`：原生强制最终输出符合指定 JSON Schema（非常适合 Arc 的结构化事实抽取与 LLM Judge）；
  - `--disable-slash-commands`：在 print 模式下关闭 slash 命令与 skill 展开，避免把小说正文里的 `/...` 误当指令；
  - `--print-timeout <duration>`：单次调用超时保护（如 `120s`）；
  - `--sandbox`：限制终端权限（纯文本生成场景可避免误触发工具副作用）。

### 模型指定（`agy models` 实测）
与当前配置 `gemini-4-neon` + `medium` 对应的模型 ID 为：
- **`gemini-4-neon-medium`**（可同时传 `--effort medium`）
- 同系列备选：`gemini-4-neon-low`、`gemini-4-neon-high`、`gemini-4-neon-xhigh`、`gemini-4-carbon-medium`、`gemini-4-hydrogen-medium`、`claude-sonnet-5-5-medium`、`claude-opus-5-5-medium` 等。

---

## 2. 子进程无头实测结果与 Token 可见性

实测命令（仅跑 1 次极短提示）：
```bash
agy -p "Reply with exactly OK" \
  --model gemini-4-neon-medium \
  --effort medium \
  --output-format json \
  --disable-slash-commands \
  --print-timeout 30s
```

实测结果：退出码 `0`，耗时 `2.40s`，stdout 返回单行干净 JSON（无 ANSI 控制符）：
```json
{
  "conversation_id": "debbc434-f556-4d7d-8a14-c3c15c9ddcda",
  "status": "SUCCESS",
  "response": "OK\n",
  "duration_seconds": 2.398192,
  "num_turns": 1,
  "usage": {
    "input_tokens": 9972,
    "output_tokens": 20,
    "thinking_tokens": 18,
    "cache_read_tokens": 0,
    "total_tokens": 9992
  }
}
```

### 关键发现
1. **子进程登录态**：子进程直接复用本机 `agy` 登录凭证，无需额外 API Key，也不经过环境变量注入密钥。
2. **Token 用量 100% 可见**：`usage` 直接给出 `input_tokens`、`output_tokens`、`thinking_tokens`、`cache_read_tokens`、`total_tokens`，可直接映射为 Arc 的 `LLMResponse.usage`（`promptTokens: usage.input_tokens`, `completionTokens: usage.output_tokens`, `totalTokens: usage.total_tokens`），无缝驱动 `ChapterTracer` 与单章预算硬熔断。
3. **固定输入 Token 开销需留意**：即使是 `"Reply with exactly OK"`，`input_tokens` 也达到 **~10k**（`agy` 作为完整 Agent CLI 会加载默认系统提示与工具声明）。
   - **工程建议**：子进程 `cwd` 指向干净空目录（避免扫描项目文件），并传 `--disable-slash-commands`；单章 `ChapterBudget.maxTokens` 需预留每次调用约 10k 的固定 input 基线（例如单章大纲 + 正文 + 抽取 3 次调用约自带 30k input 基线）。
4. **会话留痕**：每次 `-p` 会生成一条 `conversation_id` 记录，批量调用后建议视需要用 `agy conversations clean` 清理。

---

## 3. 套餐配额与限流表现

- **配额查询（不消耗生成额度）**：执行 `agy usage` 返回双层滚动额度：
  - **Five Hour Limit Remaining**（5 小时滚动窗口）
  - **Weekly Limit Remaining**（周额度窗口）
  - 且按模型池分开计费（`Gemini Models` 池与 `Claude and GPT models` 池相互独立，非常适合双池接力）。
- **限流 / 未登录 / 超时处理规范（接入 Arc 时）**：
  - 未登录或认证失效（非 0 退出码 / 含 `login`、`unauthenticated`）→ 映射为 `ARC_MODEL_UNAVAILABLE`（HTTP `503`），提示用户先在本机运行 `agy login`；
  - 触发 5 小时或周额度上限 / 429 / `quota` / `rate limit` → 映射为 `ARC_MODEL_RATE_LIMITED`（HTTP `429`），**严禁在适配器内自动重试刷请求**，直接停下由用户切换模型池或等待恢复；
  - 超出 `--print-timeout` → 映射为 `ARC_MODEL_TIMEOUT`（HTTP `504`）；
  - 错误信息统一过 `redactSecretLikeText`，不向日志或前端暴露原始凭证。

---

## 4. 接入 Arc 备选适配器的最小落地形态

只需在 `packages/core/src/arc/` 新增一个轻量 `ArcTextCompleter` 实现（约 40–60 行，无需改动 `chapter-job.ts` 与 `llm-adapter.ts`）：
1. 用 `execFile(agyBin, ["-p", combinedPrompt, "--model", model, "--effort", effort, "--output-format", "json", "--disable-slash-commands", "--print-timeout", `${timeoutSec}s`], { cwd: emptyTmpDir })` 执行；
2. `JSON.parse(stdout)` 读取 `status === "SUCCESS"`、`response` 与 `usage`；
3. 返回 `{ content: parsed.response, usage: { promptTokens: parsed.usage.input_tokens, completionTokens: parsed.usage.output_tokens, totalTokens: parsed.usage.total_tokens } }`；
4. 即可同时供给 `createInkOSArcModel` 与 `createLLMJudge` 使用（优先走项目配置的 API Key；仅在显式配置如 `ARC_SUBSCRIPTION_BACKEND=agy` 时启用，绝不悄悄替用户消耗套餐额度）。

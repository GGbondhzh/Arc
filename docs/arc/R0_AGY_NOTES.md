# R0 实测记录：`agy`（Antigravity CLI）无头调用评估

> **测试时间**：2026-12-16 ｜ **CLI 版本**：`agy 1.5.31`（`/Users/hzh/.local/bin/agy`）
> **工作目录**：干净空目录 `/tmp/arc-r0-empty`（避免扫描项目仓库）
> **总消耗**：7 次有效短生成合计 **`72,477` tokens**（占 200 万试写封顶的 **3.6%**）；配额变化：`Gemini Models Five Hour Limit 100% → 97%`，`Weekly Limit 80% → 80%`。

---

## 1. 推荐无头调用命令与模型指定

```bash
agy -p "<prompt>" \
  --model gemini-4-neon-medium \
  --effort medium \
  --output-format json \
  --disable-slash-commands \
  --json-schema '<json-schema>' \
  --print-timeout 45s
```

- **模型指定**：`neon medium` 对应 `--model gemini-4-neon-medium`（可同时传 `--effort medium`）。
- **必要保护参数**：
  - `--disable-slash-commands`：防止正文中的 `/...` 触发斜杠命令或 Skill 展开；
  - `--output-format json`：stdout 仅输出单行干净 JSON（无 ANSI 转义符）；
  - `--json-schema`：原生强制结构化 JSON 输出；
  - `--print-timeout`：单次调用硬超时。

---

## 2. 结构化 JSON 输出稳定性（3 次串行实测）

使用模拟四维核验 Schema（`{ dimension, verdict, issues: [{ code, severity }] }`, `additionalProperties: false`）连续执行 3 次：

| 轮次 | Exit | 耗时 | 外层 `status` | `hadFence`（代码围栏） | Schema 校验 | `input` | `output`（含 `thinking`） | `total` |
|---:|---:|---:|---|---|---|---:|---:|---:|
| 1 | `0` | `9,821 ms` | `SUCCESS` | `false` | **PASS** | `10,113` | `175` (`149`) | `10,288` |
| 2 | `0` | `15,190 ms` | `SUCCESS` | `false` | **PASS** | `10,120` | `216` (`190`) | `10,336` |
| 3 | `0` | `13,606 ms` | `SUCCESS` | `false` | **PASS** | `10,112` | `274` (`248`) | `10,386` |

- **结论**：**3/3（100%）通过**，**0/3 带 Markdown 代码围栏**，`JSON.parse(outer.response)` 直接一次通过；单次延迟 `9.8s – 15.2s`。

---

## 3. 四路并发限流表现（模拟四维核验）

同时通过 `Promise.all` 启动 4 个 `agy -p` 子进程（`persona` / `hook` / `timeline` / `style`），全部携带 `--json-schema`：

| 维度 | Exit | 单路耗时 | 外层 `status` | `hadFence` | Schema 校验 | `input` | `output`（含 `thinking`） | `total` |
|---|---:|---:|---|---|---|---:|---:|---:|
| `persona` | `0` | `11,063 ms` | `SUCCESS` | `false` | **PASS** | `10,115` | `235` (`209`) | `10,350` |
| `hook` | `0` | `11,308 ms` | `SUCCESS` | `false` | **PASS** | `10,114` | `315` (`289`) | `10,429` |
| `timeline` | `0` | `10,214 ms` | `SUCCESS` | `false` | **PASS** | `10,110` | `241` (`215`) | `10,351` |
| `style` | `0` | `10,122 ms` | `SUCCESS` | `false` | **PASS** | `10,115` | `222` (`196`) | `10,337` |

- **总墙钟耗时**：**`11,310 ms`**（与单次串行基本持平，4 路真并行、无本地锁阻塞）。
- **并发成功率**：**4/4（100%）成功**，**0 次 429 限流**，**0 次 Schema 失败**。
- **综合结构化稳定性**：串行 3 + 并发 4 = **7/7（100%）零围栏、零畸形 JSON**。

---

## 4. Token 用量可见性与成本注意项

每次成功返回均提供完整 5 字段 `usage`：
```json
{
  "input_tokens": 10113,
  "output_tokens": 175,
  "thinking_tokens": 149,
  "cache_read_tokens": 0,
  "total_tokens": 10288
}
```
- `total_tokens === input_tokens + output_tokens`（`thinking_tokens` 计入 `output_tokens`）。
- **关键注意（对 R3 单章 <= 15 万 token 止损线的影响）**：
  - 即使在空目录 + `--disable-slash-commands`，`agy` 每次调用仍有 **~10,115 固定 `input_tokens`**（Agent CLI 系统提示与工具定义开销），且实测 `cache_read_tokens` 均为 `0`。
  - 若单章流程拆分过多独立调用（如 `plan + draft + extract + 4路独立 CLI + revise = 8 次`），仅固定输入基线就占 **~81k tokens**，叠加正文后容易逼近 15 万止损线。
  - **工程建议**：
    1. 确定性规则能拦截的维度留在本地规则引擎，**不要为纯确定性检查起 CLI 子进程**；
    2. 四维语义核验若走 `agy`，优先合并为 1–2 次带 `--json-schema` 的结构化调用，或仅对高价值维度（如人设/伏笔）并行；
    3. 适配器里将 `usage.input_tokens` / `usage.output_tokens` 精确回填 `ChapterTracer`，预算守卫在发起每次子进程前按 `remaining >= 12_000` 做前置拦截。

---

## 5. 失败模式实测

| 失败场景 | 实测 Exit Code | 耗时 | stdout 形态 | stderr 形态 | 建议映射的 Arc 错误码 |
|---|---:|---:|---|---|---|
| 非法模型名（`--model nonexistent-model-r0`） | `1` | `5,357 ms` | 合法 JSON：`{"status":"ERROR","error":"invalid model selection ..."}` | `error: invalid model selection ...` + 可用模型列表 | `ARC_MODEL_UNAVAILABLE` (503) |
| 超时（`--print-timeout 50ms`） | `3` | `4,889 ms` | 合法 JSON：`{"status":"ERROR","error":"print timeout after 50ms ...","usage":{"input_tokens":0,...}}` | 含结构化 `AGY_ERROR: {"short_error":"...","status":"DEADLINE_EXCEEDED"}` | `ARC_MODEL_TIMEOUT` (504) |
| 限流 / 配额耗尽（未触发，按协议约定） | 非 0 | — | `status: "ERROR"` | `AGY_ERROR` 含 `RESOURCE_EXHAUSTED` / `429` / `quota` | `ARC_MODEL_RATE_LIMITED` (429，**严禁自动重试**) |

- **亮点**：失败时 stdout 依然输出可解析 JSON（`status: "ERROR"`），stderr 还提供 `AGY_ERROR: {...}` 结构化错误码（如 `DEADLINE_EXCEEDED`），适配器解析成本极低、不依赖 fragile 英文正则。

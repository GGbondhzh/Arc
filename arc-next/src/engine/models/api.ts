import { z } from "zod";
import { BACKENDS, type ApiProvider, type BackendName, type Effort } from "../../shared/domain.ts";
import type { KeyTestErrorKind, KeyTestResult } from "../../shared/ipc.ts";
import type { ApiLedger } from "./api-ledger.ts";
import type { Backend, ModelRequest } from "./claude-cli.ts";
import { ModelError, redact, type ModelErrorCode } from "./errors.ts";
import { estimateTokens, usageTotal, type Usage } from "./ledger.ts";
import { isPeak, MICRO, priceMicro } from "./pricing.ts";

/**
 * Room for thinking on top of the answer: at both services the output limit covers the two together.
 * It is also what the worst-case price is based on.
 */
const THINKING: Record<Effort, number> = { low: 12_000, medium: 24_000, high: 48_000, max: 96_000 };
export const PROVIDER_LABEL: Record<ApiProvider, string> = { deepseek: "DeepSeek", gemini: "Gemini" };
export const missingKey = (providers: ApiProvider[]) => `还没有填写 ${providers.map((p) => PROVIDER_LABEL[p]).join("、")} 的 API key。请在设置里填写，或把用到它的阶段换成别的后端`;

type Finished = { usage: Usage; model: string; text: string; /** Why there is no usable answer, although the request was billed. */ stopped?: { code: ModelErrorCode; message: string } };
interface Service {
  timeoutMs: (effort: Effort) => number;
  outputLimit: (request: ModelRequest, effort: Effort) => number;
  send: (model: string, key: string, request: ModelRequest, effort: Effort, maxOutput: number) => { url: string; headers: Record<string, string>; body: object };
  /** Throws when the body is not what the service documents. */
  read: (body: unknown) => Finished;
  /** A refused request: it did no work and is not billed. undefined = cannot tell. */
  refused: (status: number, detail: string) => { code: ModelErrorCode; message: string } | undefined;
}

const count = z.number().int().nonnegative();
const DeepSeekReply = z.object({
  model: z.string(),
  choices: z.array(z.object({ finish_reason: z.string().nullish(), message: z.object({ content: z.string().nullish() }) })).min(1),
  usage: z.object({ prompt_tokens: count, completion_tokens: count, prompt_cache_hit_tokens: count.default(0), completion_tokens_details: z.object({ reasoning_tokens: count.default(0) }).nullish() }),
});
const deepseek: Service = {
  // While it works it sends blank lines, so a long answer does not look like a dead connection.
  timeoutMs: (effort) => effort === "low" ? 300_000 : 900_000,
  outputLimit: (r, effort) => r.maxOutputTokens + THINKING[effort],
  send: (model, key, r, effort, maxOutput) => ({
    url: "https://api.deepseek.com/chat/completions", headers: { authorization: `Bearer ${key}` },
    body: {
      model, messages: [{ role: "system", content: r.system }, { role: "user", content: r.prompt }],
      thinking: { type: "enabled" }, reasoning_effort: effort, max_tokens: maxOutput, stream: false,
      ...(r.jsonSchema ? { response_format: { type: "json_object" } } : {}),
    },
  }),
  read: (body) => {
    const { model, usage: u, choices: [choice] } = DeepSeekReply.parse(body), reason = choice!.finish_reason;
    return {
      model, text: choice!.message.content ?? "",
      usage: { input: Math.max(0, u.prompt_tokens - u.prompt_cache_hit_tokens), cacheRead: u.prompt_cache_hit_tokens, cacheWrite: 0, output: u.completion_tokens, thinking: u.completion_tokens_details?.reasoning_tokens ?? 0 },
      ...(reason === "length" ? { stopped: { code: "OUTPUT_LIMIT", message: "DeepSeek 的回答超过长度上限，被截断了。可以降低思考档位后再继续" } as const }
        : reason === "content_filter" ? { stopped: { code: "FAILED", message: "DeepSeek 的内容审核拦下了这次回答" } as const }
        : reason && reason !== "stop" ? { stopped: { code: "FAILED", message: `DeepSeek 中途停止（${reason}）` } as const } : {}),
    };
  },
  refused: (status, detail) => status === 401 || status === 403 ? { code: "UNAVAILABLE", message: "DeepSeek 不接受这个 API key，请在设置里重新填写" }
    : status === 402 ? { code: "UNAVAILABLE", message: "DeepSeek 账户余额不足，请先充值" }
    : status === 429 ? { code: "RATE_LIMITED", message: "DeepSeek 请求过于频繁，请稍后再继续" }
    : status === 503 ? { code: "FAILED", message: "DeepSeek 服务器繁忙，没有处理这次请求，请稍后再继续" }
    : status >= 400 && status < 500 && status !== 408 ? { code: "FAILED", message: `DeepSeek 拒绝了请求（${status}）：${detail}` } : undefined,
};

const GeminiReply = z.object({
  modelVersion: z.string().default("gemini"),
  candidates: z.array(z.object({ finishReason: z.string().nullish(), content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).default([]) }).nullish() })).default([]),
  promptFeedback: z.object({ blockReason: z.string().nullish() }).nullish(),
  usageMetadata: z.object({ promptTokenCount: count.default(0), cachedContentTokenCount: count.default(0), candidatesTokenCount: count.default(0), thoughtsTokenCount: count.default(0) }),
});
const gemini: Service = {
  // Sends nothing until it is done, and Node gives up on a silent connection after 300 seconds.
  timeoutMs: () => 290_000,
  outputLimit: (r, effort) => Math.min(65_536, r.maxOutputTokens + THINKING[effort]),
  send: (model, key, r, effort, maxOutput) => ({
    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, headers: { "x-goog-api-key": key },
    body: {
      systemInstruction: { parts: [{ text: r.system }] }, contents: [{ role: "user", parts: [{ text: r.prompt }] }],
      generationConfig: { maxOutputTokens: maxOutput, thinkingConfig: { thinkingLevel: effort.toUpperCase() }, ...(r.jsonSchema ? { responseMimeType: "application/json" } : {}) },
    },
  }),
  read: (body) => {
    const { modelVersion, candidates: [candidate], promptFeedback, usageMetadata: u } = GeminiReply.parse(body), reason = candidate?.finishReason;
    return {
      model: modelVersion, text: (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join(""),
      usage: { input: Math.max(0, u.promptTokenCount - u.cachedContentTokenCount), cacheRead: u.cachedContentTokenCount, cacheWrite: 0, output: u.candidatesTokenCount + u.thoughtsTokenCount, thinking: u.thoughtsTokenCount },
      ...(!candidate ? { stopped: { code: "FAILED", message: `Gemini 拦下了这次请求（${promptFeedback?.blockReason ?? "没有说明原因"}）` } as const }
        : reason === "MAX_TOKENS" ? { stopped: { code: "OUTPUT_LIMIT", message: "Gemini 的回答超过长度上限，被截断了。可以降低思考档位后再继续" } as const }
        : reason && reason !== "STOP" ? { stopped: { code: "FAILED", message: `Gemini 中途停止（${reason}）` } as const } : {}),
    };
  },
  refused: (status, detail) => status === 401 || status === 403 || /api[ _]key not valid|API_KEY_INVALID/i.test(detail) ? { code: "UNAVAILABLE", message: "Gemini 不接受这个 API key，请在设置里重新填写" }
    : /location is not supported/i.test(detail) ? { code: "UNAVAILABLE", message: "Gemini API 不支持你当前所在的地区" }
    : status === 404 ? { code: "UNAVAILABLE", message: "Gemini 没有这个模型，或你的 key 不能使用它" }
    : status === 429 ? { code: "RATE_LIMITED", message: "Gemini 免费额度已用完或请求过于频繁，请稍后再继续" }
    : status === 503 ? { code: "FAILED", message: "Gemini 服务器繁忙，没有处理这次请求，请稍后再继续" }
    : status >= 400 && status < 500 && status !== 408 ? { code: "FAILED", message: `Gemini 拒绝了请求（${status}）：${detail}` } : undefined,
};
const SERVICES: Record<ApiProvider, Service> = { deepseek, gemini };

/** The connection was never made, so nothing can have been billed. */
const NOT_SENT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "UND_ERR_CONNECT_TIMEOUT"]);
const errnoOf = (error: unknown): string => {
  for (let e = error as { code?: unknown; cause?: unknown; errors?: unknown[] } | undefined, depth = 0; e && depth < 5; depth++) {
    if (typeof e.code === "string") return e.code;
    e = (e.cause ?? e.errors?.[0]) as typeof e;
  }
  return "";
};

export interface ApiOptions {
  model: BackendName; effort: Effort; ledger: ApiLedger; cnyPerUsd: number;
  /** Asked for once per call and not kept. null = the author has not saved one. */
  key: (provider: ApiProvider, signal?: AbortSignal) => Promise<string | null>;
  fetch?: typeof fetch; now?: () => Date;
}

export function createApiBackend({ model, effort, ledger, cnyPerUsd, key: getKey, now = () => new Date(), ...options }: ApiOptions): Backend {
  const { provider } = BACKENDS[model];
  if (!provider) throw new RangeError(`${model} is not an API backend`);
  const service = SERVICES[provider], label = PROVIDER_LABEL[provider], limitMs = (r: ModelRequest) => r.timeoutMs ?? service.timeoutMs(effort);
  // Neither service is given the schema to enforce: it goes into the instructions, and the host checks the answer as for every backend.
  const prepared = (r: ModelRequest): ModelRequest => r.jsonSchema ? { ...r, system: `${r.system}\n\n只输出一个 JSON 对象，不要解释。必须符合这个 JSON Schema：\n${JSON.stringify(r.jsonSchema)}` } : r;
  const worst = (r: ModelRequest): Usage => ({ input: 100 + estimateTokens(prepared(r).system) + estimateTokens(r.prompt), output: service.outputLimit(r, effort), cacheWrite: 0, cacheRead: 0 });
  const estimate = (r: ModelRequest) => usageTotal(worst(r));
  // DeepSeek does not say which moment sets the price, so the dearer end counts. Peak hours are longer than any timeout.
  const price = (usage: Usage, from: Date, to: Date) => priceMicro(model, usage, isPeak(from) || isPeak(to), cnyPerUsd);
  const estimateMicro = (r: ModelRequest) => price(worst(r), now(), new Date(now().getTime() + limitMs(r)));

  return {
    name: model, estimate, estimateMicro,
    call: async (request) => {
      const started = now(), reserved = estimateMicro(request), id = ledger.reserve(model, request.purpose, reserved, cnyPerUsd);
      const release = (code: ModelErrorCode, message: string): never => { ledger.release(id, code); throw new ModelError(code, message); };
      const lost = (code: ModelErrorCode, message: string): never => { ledger.unknown(id, code); throw new ModelError(code, message, { outcomeUnknown: true, charged: estimate(request), costMicro: reserved }); };

      let key: string | null;
      try { key = await getKey(provider, request.signal); } catch (error) {
        return request.signal?.aborted ? release("CANCELLED", "已取消，请求未发出") : release("UNAVAILABLE", `读不到 ${label} 的 API key：${redact((error as Error).message)}`);
      }
      if (!key) return release("UNAVAILABLE", missingKey([provider]));
      if (request.signal?.aborted) return release("CANCELLED", "已取消，请求未发出");

      const secret = key, clean = (text: string) => redact(text.replaceAll(secret, "[REDACTED]")).slice(0, 300);
      const timeout = AbortSignal.timeout(limitMs(request)), { url, headers, body } = service.send(model, secret, prepared(request), effort, service.outputLimit(request, effort));
      let status: number, text: string;
      try {
        // redirect: the key must not follow a redirect to another host.
        const response = await (options.fetch ?? fetch)(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), redirect: "error", signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout });
        status = response.status;
        text = await response.text();
      } catch (error) {
        const errno = errnoOf(error);
        if (request.signal?.aborted) return lost("CANCELLED", "已取消");
        if (timeout.aborted) return lost("TIMEOUT", `${label} 在 ${Math.round(limitMs(request) / 1000)} 秒内没有返回结果`);
        if (NOT_SENT.has(errno)) return release("UNAVAILABLE", `连不上 ${label}（${errno}），请检查网络或代理`);
        return lost("FAILED", `与 ${label} 的连接中断${errno ? `（${errno}）` : ""}`);
      }
      const ended = now(), durationMs = ended.getTime() - started.getTime();

      if (status !== 200) {
        const refusal = service.refused(status, clean(errorText(text)));
        return refusal ? release(refusal.code, refusal.message) : lost("FAILED", `${label} 服务器出错（${status}），不确定是否已计费`);
      }
      let reply: Finished;
      try { reply = service.read(JSON.parse(text)); } catch { return lost("FAILED", `看不懂 ${label} 的回答格式，没有拿到用量`); }
      const costMicro = price(reply.usage, started, ended);
      ledger.settle(id, reply.usage, costMicro, durationMs, reply.stopped?.code ?? "ok");
      if (reply.stopped) throw new ModelError(reply.stopped.code, reply.stopped.message, { charged: usageTotal(reply.usage), costMicro });
      return { text: reply.text, usage: reply.usage, durationMs, turns: 1, model: reply.model, costMicro };
    },
  };
}

/** Both services answer errors with { error: { message } }; a proxy in between may not. */
function errorText(body: string): string {
  try { const { error } = JSON.parse(body) as { error?: { message?: unknown; status?: unknown; details?: unknown } }; if (typeof error?.message === "string") return `${error.message} ${JSON.stringify(error.details ?? "")}`; } catch { /* not JSON */ }
  return body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

const ZERO_USAGE: Usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, thinking: 0 };
const DeepSeekBalance = z.object({
  is_available: z.boolean().optional(),
  balance_infos: z.array(z.object({
    currency: z.string().min(1),
    total_balance: z.string().min(1),
  })).default([]),
});

function formatBalance(parsed: z.infer<typeof DeepSeekBalance>): string | null {
  if (parsed.balance_infos.length === 0) return null;
  const parts = parsed.balance_infos.map((info) => {
    const cur = info.currency.toUpperCase();
    if (cur === "CNY") return `¥${info.total_balance}`;
    if (cur === "USD") return `$${info.total_balance}`;
    return `${info.total_balance} ${cur}`;
  });
  const text = parts.join(" / ");
  return parsed.is_available === false ? `${text}（余额不足）` : text;
}

export interface ApiTestOptions {
  provider: ApiProvider;
  ledger: ApiLedger;
  cnyPerUsd: number;
  key: (provider: ApiProvider, signal?: AbortSignal) => Promise<string | null>;
  fetch?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

/**
 * Minimal real connection check using the saved key.
 * - DeepSeek: GET /user/balance (validates key, returns real balance if present, ¥0 cost, recorded honestly in ledger).
 * - Gemini: minimal generateContent on gemini-3.5-flash-lite (validates key & endpoint, records actual usage & cost in ledger).
 * Never exposes the key in any output or error message.
 */
export async function testApiConnection({
  provider, ledger, cnyPerUsd, key: getKey, fetch: doFetch = fetch, now = () => new Date(), timeoutMs = 15_000,
}: ApiTestOptions): Promise<KeyTestResult> {
  const label = PROVIDER_LABEL[provider];
  const started = now();
  const fail = (errorKind: KeyTestErrorKind, message: string, ended = now(), costCny = 0): KeyTestResult => ({
    provider,
    ok: false,
    checkedAt: ended.toISOString(),
    latencyMs: Math.max(0, Math.round(ended.getTime() - started.getTime())),
    balance: null,
    costCny,
    errorKind,
    message,
  });

  let key: string | null;
  try {
    key = await getKey(provider);
  } catch (error) {
    return fail("other", `读不到 ${label} 的 API key：${redact((error as Error).message)}`);
  }
  if (!key) return fail("invalid_key", missingKey([provider]));

  const secret = key;
  const clean = (text: string) => redact(text.replaceAll(secret, "[REDACTED]")).slice(0, 240);
  const backend: BackendName = provider === "deepseek" ? "deepseek-flash" : "gemini-3.5-flash-lite";
  const ledgerId = ledger.reserve(backend, "keys.test", 0, cnyPerUsd);
  const timeout = AbortSignal.timeout(timeoutMs);

  let status: number;
  let bodyText: string;
  try {
    const response = provider === "deepseek"
      ? await doFetch("https://api.deepseek.com/user/balance", {
          method: "GET",
          headers: { authorization: `Bearer ${secret}`, accept: "application/json" },
          redirect: "error",
          signal: timeout,
        })
      : await doFetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent", {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": secret },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: "Reply OK." }] }],
            generationConfig: { maxOutputTokens: 64, thinkingConfig: { thinkingLevel: "LOW" } },
          }),
          redirect: "error",
          signal: timeout,
        });
    status = response.status;
    bodyText = await response.text();
  } catch (error) {
    const ended = now();
    const errno = errnoOf(error);
    if (timeout.aborted || errno === "UND_ERR_CONNECT_TIMEOUT" || errno === "ETIMEDOUT") {
      ledger.release(ledgerId, "timeout");
      return fail("timeout", `${label} 在 ${Math.round(timeoutMs / 1000)} 秒内没有响应`, ended);
    }
    ledger.release(ledgerId, "network");
    const suffix = errno ? `（${errno}）` : "";
    return fail("network", `无法连接到 ${label}${suffix}，请检查网络或代理`, ended);
  }

  const ended = now();
  const durationMs = Math.max(0, Math.round(ended.getTime() - started.getTime()));

  if (status !== 200) {
    const detail = clean(errorText(bodyText));
    if (status === 401 || status === 403 || (provider === "gemini" && /api[ _]key not valid|API_KEY_INVALID/i.test(detail))) {
      ledger.release(ledgerId, "invalid_key");
      return fail("invalid_key", `${label} 不接受这个 API key，请检查后重新填写`, ended);
    }
    if (status === 429) {
      ledger.release(ledgerId, "rate_limit");
      return fail("rate_limit", provider === "gemini" ? "Gemini 免费额度已用完或请求过于频繁（429），请稍后重试" : "DeepSeek 请求过于频繁（429），请稍后重试", ended);
    }
    if (status === 503) {
      ledger.release(ledgerId, "rate_limit");
      return fail("rate_limit", `${label} 服务器繁忙（503），请稍后重试`, ended);
    }
    if (status === 408 || status === 504) {
      ledger.release(ledgerId, "timeout");
      return fail("timeout", `${label} 响应超时（${status}），请稍后重试`, ended);
    }
    if (provider === "deepseek" && status === 402) {
      ledger.release(ledgerId, "other");
      return fail("other", "DeepSeek 账户余额不足（402），请先充值", ended);
    }
    if (provider === "gemini" && /location is not supported/i.test(detail)) {
      ledger.release(ledgerId, "other");
      return fail("other", "Gemini API 不支持当前所在地区", ended);
    }
    if (provider === "gemini" && status === 404) {
      ledger.release(ledgerId, "other");
      return fail("other", "Gemini 未找到测试模型，或当前 key 无权访问", ended);
    }
    ledger.release(ledgerId, "other");
    return fail("other", `${label} 返回异常（${status}）${detail ? `：${detail}` : ""}`, ended);
  }

  if (provider === "deepseek") {
    let parsed: z.infer<typeof DeepSeekBalance>;
    try {
      parsed = DeepSeekBalance.parse(JSON.parse(bodyText));
    } catch {
      ledger.release(ledgerId, "other");
      return fail("other", "DeepSeek 返回格式异常，无法确认连接状态", ended);
    }
    const balance = formatBalance(parsed);
    ledger.settle(ledgerId, ZERO_USAGE, 0, durationMs, "ok");
    return {
      provider,
      ok: true,
      checkedAt: ended.toISOString(),
      latencyMs: durationMs,
      balance,
      costCny: 0,
      errorKind: null,
      message: balance ? `连接正常 · 余额 ${balance}` : "连接正常",
    };
  }

  let parsed: z.infer<typeof GeminiReply>;
  try {
    parsed = GeminiReply.parse(JSON.parse(bodyText));
  } catch {
    ledger.release(ledgerId, "other");
    return fail("other", "Gemini 返回格式异常，无法确认连接状态", ended);
  }
  const u = parsed.usageMetadata;
  const usage: Usage = {
    input: Math.max(0, u.promptTokenCount - u.cachedContentTokenCount),
    cacheRead: u.cachedContentTokenCount,
    cacheWrite: 0,
    output: u.candidatesTokenCount + u.thoughtsTokenCount,
    thinking: u.thoughtsTokenCount,
  };
  const costMicro = priceMicro(backend, usage, false, cnyPerUsd);
  ledger.settle(ledgerId, usage, costMicro, durationMs, "ok");
  return {
    provider,
    ok: true,
    checkedAt: ended.toISOString(),
    latencyMs: durationMs,
    balance: null,
    costCny: costMicro / MICRO,
    errorKind: null,
    message: "连接正常",
  };
}

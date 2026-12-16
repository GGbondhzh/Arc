import { z } from "zod";
import { cliEnv, type Backend, type ModelRequest } from "./claude-cli.ts";
import { classify, ModelError, redact } from "./errors.ts";
import { estimateTokens, usageTotal, type Ledger, type Usage } from "./ledger.ts";
import { runProcess, type Runner } from "./process.ts";

/** Measured in R0: the CLI's own prompt costs about 10,100 tokens on every call. */
export const AGY_FIXED_INPUT = 10_500;
const Reply = z.object({
  status: z.string(), response: z.string().optional(), error: z.string().optional(),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number(), cache_read_tokens: z.number().default(0) }).optional(),
});

/** agy has no output limit flag, so unlike claude this estimate is likely, not guaranteed: thinking is allowed for by doubling. */
export const estimateAgyCall = (r: ModelRequest) =>
  AGY_FIXED_INPUT + estimateTokens(r.system) + estimateTokens(r.prompt) + (r.jsonSchema ? estimateTokens(JSON.stringify(r.jsonSchema)) : 0) + r.maxOutputTokens * 2;

export function createAgyCli(options: { ledger: Ledger; model?: string; effort?: string; runner?: Runner; env?: NodeJS.ProcessEnv }): Backend {
  const run = options.runner ?? runProcess;
  const call: Backend["call"] = async (request) => {
    const estimate = estimateAgyCall(request), started = Date.now();
    const callId = options.ledger.reserve("agy", request.purpose, estimate);
    const timeoutMs = request.timeoutMs ?? 300_000, model = options.model ?? "gemini-4-neon-medium";
    const r = await run({
      command: "agy",
      // Empty temp directory, sandboxed, and no --dangerously-skip-permissions: nothing can approve a tool call.
      args: ["-p", `${request.system}\n\n────────\n\n${request.prompt}`, "--model", model, "--effort", options.effort ?? "medium", "--output-format", "json",
        "--disable-slash-commands", "--sandbox", "--print-timeout", `${Math.ceil(timeoutMs / 1000)}s`,
        ...(request.jsonSchema ? ["--json-schema", JSON.stringify(request.jsonSchema)] : [])],
      input: "", env: cliEnv(options.env ?? process.env, request.maxOutputTokens), timeoutMs: timeoutMs + 5000, signal: request.signal,
    }).catch((error: unknown) => { options.ledger.unknown(callId, "runner-failed"); throw error; });

    if (r.ended === "spawn-error") {
      options.ledger.release(callId, r.errno ?? "spawn-error");
      if (r.errno === "ABORTED") throw new ModelError("CANCELLED", "已取消，请求未发出");
      throw new ModelError("UNAVAILABLE", `无法启动 agy CLI（${r.errno}）`);
    }
    let reply: z.infer<typeof Reply> | undefined;
    try { reply = Reply.parse(JSON.parse(r.stdout)); } catch { /* handled below */ }
    const u = reply?.usage, usage: Usage | undefined = u && { input: Math.max(0, u.input_tokens - u.cache_read_tokens), output: u.output_tokens, cacheWrite: 0, cacheRead: u.cache_read_tokens };
    const durationMs = Date.now() - started;
    if (reply?.status === "SUCCESS" && typeof reply.response === "string" && usage) {
      options.ledger.settle(callId, usage, durationMs, "ok");
      return { text: reply.response, usage, durationMs, turns: 1, model };
    }
    const detail = redact(`${reply?.error ?? ""} ${r.stderr}`.trim()).slice(0, 300);
    const timedOut = r.ended === "timeout" || /DEADLINE_EXCEEDED|print timeout/i.test(detail);
    const code = timedOut ? "TIMEOUT" : r.ended === "cancelled" ? "CANCELLED" : /RESOURCE_EXHAUSTED/i.test(detail) ? "RATE_LIMITED" : /invalid model/i.test(detail) ? "UNAVAILABLE" : classify(detail);
    if (usage && usageTotal(usage) > 0) {
      options.ledger.settle(callId, usage, durationMs, code);
      throw new ModelError(code, detail, { charged: usageTotal(usage) });
    }
    // Rejected before any work (bad model, not logged in, rate limited) is a known outcome; anything else is not.
    const known = code === "UNAVAILABLE" || code === "RATE_LIMITED";
    if (known) options.ledger.release(callId, code); else options.ledger.unknown(callId, code);
    throw new ModelError(code, detail || `agy CLI 没有返回结果（exit ${r.code}）`, known ? {} : { outcomeUnknown: true, charged: estimate });
  };
  return { name: "agy", call, estimate: estimateAgyCall };
}

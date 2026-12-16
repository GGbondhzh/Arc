import { z } from "zod";
import { classify, ModelError, redact } from "./errors.ts";
import { estimateTokens, usageTotal, type Ledger, type Usage } from "./ledger.ts";
import { runProcess, type Runner } from "./process.ts";

export interface ModelRequest {
  purpose: string; system: string; prompt: string;
  /** When set, the CLI enforces this JSON Schema and returns `structured`. */
  jsonSchema?: object;
  maxOutputTokens: number; timeoutMs?: number; signal?: AbortSignal;
}
export interface ModelReply { text: string; structured?: unknown; usage: Usage; durationMs: number; turns: number; model: string; /** What an API call cost, in millionths of a yuan. Absent for plan backends. */ costMicro?: number }
export type ModelCall = (request: ModelRequest) => Promise<ModelReply>;
/** estimate is the worst case in tokens, known before sending. estimateMicro is its price and exists only for API backends. */
export interface Backend { name: string; call: ModelCall; estimate: (request: ModelRequest) => number; estimateMicro?: (request: ModelRequest) => number }

/**
 * Measured on CLI 2.1.348: after hitting the output limit the CLI retries by itself, four
 * turns in total, and bills every turn. Reservations therefore cover four attempts.
 */
export const CLI_ATTEMPTS = 4;
export const CLAUDE_FIXED_INPUT = 1500;

const Reply = z.object({
  type: z.literal("result"), subtype: z.string(), is_error: z.boolean(),
  result: z.string().optional(), structured_output: z.unknown().optional(),
  num_turns: z.number().default(0), duration_ms: z.number().default(0),
  api_error_status: z.number().nullish(),
  usage: z.object({
    input_tokens: z.number(), output_tokens: z.number(),
    cache_creation_input_tokens: z.number().default(0), cache_read_input_tokens: z.number().default(0),
  }).optional(),
  modelUsage: z.record(z.string(), z.unknown()).default({}),
});

/** Drop the parent agent session's variables so behaviour matches a CLI the author starts themselves. */
export function cliEnv(env: NodeJS.ProcessEnv, maxOutputTokens: number): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(([k]) => !/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_AGENT_SDK|CLAUDE_PID$|CLAUDE_EFFORT$|T3CODE_|ANTHROPIC_)/.test(k));
  return { ...Object.fromEntries(kept), CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxOutputTokens) };
}

export function estimateClaudeCall(r: ModelRequest): number {
  const input = CLAUDE_FIXED_INPUT + estimateTokens(r.system) + estimateTokens(r.prompt) + (r.jsonSchema ? estimateTokens(JSON.stringify(r.jsonSchema)) : 0);
  return (input + r.maxOutputTokens) * CLI_ATTEMPTS;
}

export function createClaudeCli(options: { ledger: Ledger; model?: string; effort?: string; runner?: Runner; env?: NodeJS.ProcessEnv }): ModelCall {
  const run = options.runner ?? runProcess;
  return async (request) => {
    const estimate = estimateClaudeCall(request);
    const callId = options.ledger.reserve("claude", request.purpose, estimate);
    const r = await run({
      command: "claude",
      args: ["-p", "--output-format", "json", "--model", options.model ?? "opus", "--effort", options.effort ?? "medium",
        "--tools", "", "--strict-mcp-config", "--safe-mode", "--no-session-persistence", "--system-prompt", request.system,
        ...(request.jsonSchema ? ["--json-schema", JSON.stringify(request.jsonSchema)] : [])],
      input: request.prompt, env: cliEnv(options.env ?? process.env, request.maxOutputTokens),
      timeoutMs: request.timeoutMs ?? 300_000, signal: request.signal,
    }).catch((error: unknown) => { options.ledger.unknown(callId, "runner-failed"); throw error; });

    if (r.ended === "spawn-error") {
      options.ledger.release(callId, r.errno ?? "spawn-error");
      if (r.errno === "ABORTED") throw new ModelError("CANCELLED", "已取消，请求未发出");
      throw new ModelError("UNAVAILABLE", `无法启动 claude CLI（${r.errno}）`);
    }
    let reply: z.infer<typeof Reply> | undefined;
    try { reply = Reply.parse(JSON.parse(r.stdout)); } catch { /* handled below */ }

    if (reply?.usage) {
      const u = reply.usage;
      const usage: Usage = { input: u.input_tokens, output: u.output_tokens, cacheWrite: u.cache_creation_input_tokens, cacheRead: u.cache_read_input_tokens };
      if (!reply.is_error && reply.subtype === "success" && typeof reply.result === "string") {
        options.ledger.settle(callId, usage, reply.duration_ms, "ok");
        return {
          text: reply.result, usage, durationMs: reply.duration_ms, turns: reply.num_turns, model: Object.keys(reply.modelUsage)[0] ?? "unknown",
          ...(reply.structured_output === undefined || reply.structured_output === null ? {} : { structured: reply.structured_output }),
        };
      }
      const detail = redact(`${reply.subtype}: ${reply.result ?? ""}`).slice(0, 300);
      const code = classify(detail, reply.api_error_status);
      options.ledger.settle(callId, usage, reply.duration_ms, code);
      throw new ModelError(code, detail, { charged: usageTotal(usage) });
    }
    const detail = redact((r.stderr || r.stdout).trim()).slice(0, 300);
    const code = r.ended === "timeout" ? "TIMEOUT" : r.ended === "cancelled" ? "CANCELLED" : classify(detail);
    options.ledger.unknown(callId, code);
    throw new ModelError(code, detail || `claude CLI 没有返回结果（exit ${r.code}）`, { outcomeUnknown: true, charged: estimate });
  };
}

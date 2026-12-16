import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { LLMMessage, LLMResponse } from "../llm/provider.js";
import { ArcError, readJsonFile } from "./hash.js";
import { redactSecretLikeText, type ArcTextCompleter } from "./llm-adapter.js";

/**
 * Local CLI model backend: runs the user's already-logged-in `claude` CLI in
 * headless mode (`claude -p --output-format json`), so Arc can use the user's
 * subscription instead of an API key. Upstream InkOS has no such provider.
 *
 * - No tools, no MCP servers, no session persistence; our system prompt replaces the default.
 * - Runs in an empty temp cwd so no project CLAUDE.md is picked up.
 * - Strips parent agent-session env vars (CLAUDECODE, CLAUDE_CODE_*, …) so the child
 *   behaves like a CLI the user starts from their own terminal; login comes from the
 *   user's local credential store. This module never reads or prints credentials.
 * - Token usage comes from the CLI's JSON `usage` (input + cache_creation + cache_read → prompt).
 * - The CLI has no temperature flag; requested temperatures are ignored (documented limit).
 */

export interface ClaudeCliOptions {
  readonly command?: string;
  /** CLI model alias or full name, e.g. "opus" (default), "sonnet". */
  readonly model?: string;
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max";
  readonly timeoutMs?: number;
  /** Test seam: replaces child_process.spawn. */
  readonly runner?: CliRunner;
  /** Receives per-call metadata (duration, API-equivalent cost estimate, model). */
  readonly onCall?: (meta: { durationMs: number; costUsdEstimate?: number; model?: string }) => void;
}

export interface CliRunResult { readonly code: number | null; readonly stdout: string; readonly stderr: string; readonly spawnError?: NodeJS.ErrnoException }
export type CliRunner = (command: string, args: ReadonlyArray<string>, input: string, options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }) => Promise<CliRunResult>;

const STRIP_ENV = /^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_SDK|CLAUDE_PID$|CLAUDE_EFFORT$|T3CODE_)/;

export function childEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !STRIP_ENV.test(k)));
}

const defaultRunner: CliRunner = (command, args, input, options) => new Promise((resolve) => {
  let stdout = "";
  let stderr = "";
  let settled = false;
  const child = spawn(command, [...args], { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] });
  const timer = setTimeout(() => { child.kill("SIGTERM"); }, options.timeoutMs);
  child.stdout.on("data", (d) => { stdout += d; });
  child.stderr.on("data", (d) => { stderr += d; });
  child.on("error", (error) => { if (!settled) { settled = true; clearTimeout(timer); resolve({ code: null, stdout, stderr, spawnError: error }); } });
  child.on("close", (code, signal) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve({ code: signal ? null : code, stdout, stderr: signal === "SIGTERM" ? `${stderr}\n[timeout after ${options.timeoutMs}ms]` : stderr });
  });
  child.stdin.end(input);
});

const CliJsonSchema = z.object({
  type: z.literal("result"),
  subtype: z.string(),
  is_error: z.boolean(),
  result: z.string().optional(),
  duration_ms: z.number().optional(),
  total_cost_usd: z.number().optional(),
  usage: z.object({
    input_tokens: z.number().default(0),
    output_tokens: z.number().default(0),
    cache_creation_input_tokens: z.number().default(0),
    cache_read_input_tokens: z.number().default(0),
  }).passthrough().optional(),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

/** Flatten chat messages: system → --system-prompt; the rest → one prompt with role markers. */
export function flattenMessages(messages: ReadonlyArray<LLMMessage>): { system: string; prompt: string } {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const turns = messages.filter((m) => m.role !== "system");
  if (turns.length === 1) return { system, prompt: turns[0]!.content };
  const prompt = turns.map((m) => (m.role === "assistant" ? `【你上一轮的输出】\n${m.content}` : `【用户】\n${m.content}`)).join("\n\n");
  return { system, prompt };
}

function classify(text: string): string {
  if (/usage limit|rate.?limit|\b429\b|overloaded|too many requests|quota/i.test(text)) return "ARC_MODEL_RATE_LIMITED";
  if (/not logged in|please run \/login|invalid api key|authentication|unauthori[sz]ed|\b401\b|credit balance/i.test(text)) return "ARC_MODEL_UNAVAILABLE";
  if (/timeout after/i.test(text)) return "ARC_MODEL_TIMEOUT";
  if (/prompt is too long|context (window|length)/i.test(text)) return "ARC_CONTEXT_EXCEEDED";
  return "ARC_MODEL_FAILED";
}

export function createClaudeCliCompleter(options: ClaudeCliOptions = {}): ArcTextCompleter {
  const command = options.command ?? "claude";
  const run = options.runner ?? defaultRunner;
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  return async (messages): Promise<LLMResponse> => {
    const { system, prompt } = flattenMessages(messages);
    const args = [
      "-p", "--output-format", "json",
      "--model", options.model ?? "opus",
      ...(options.effort ? ["--effort", options.effort] : []),
      "--tools", "", "--no-session-persistence", "--strict-mcp-config",
      ...(system ? ["--system-prompt", system] : []),
    ];
    const cwd = await mkdtemp(join(tmpdir(), "arc-cli-"));
    let result: CliRunResult;
    try {
      result = await run(command, args, prompt, { cwd, env: childEnv(), timeoutMs });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
    if (result.spawnError) {
      const code = result.spawnError.code === "ENOENT" ? "ARC_MODEL_UNAVAILABLE" : "ARC_MODEL_FAILED";
      throw new ArcError(code, `Cannot start "${command}" CLI: ${result.spawnError.code ?? result.spawnError.message}`);
    }
    let parsed: z.infer<typeof CliJsonSchema> | undefined;
    try { parsed = CliJsonSchema.parse(JSON.parse(result.stdout)); } catch { parsed = undefined; }
    if (!parsed) {
      const detail = redactSecretLikeText(`${result.stderr || result.stdout}`.trim().slice(0, 400));
      throw new ArcError(classify(detail), `claude CLI returned no JSON result (exit ${result.code}): ${detail}`);
    }
    if (parsed.is_error || parsed.subtype !== "success" || typeof parsed.result !== "string") {
      const detail = redactSecretLikeText(`${parsed.subtype}: ${parsed.result ?? result.stderr}`.slice(0, 400));
      throw new ArcError(classify(detail), `claude CLI error: ${detail}`);
    }
    const u = parsed.usage;
    const promptTokens = u ? u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens : 0;
    const completionTokens = u?.output_tokens ?? 0;
    options.onCall?.({
      durationMs: parsed.duration_ms ?? 0,
      ...(parsed.total_cost_usd !== undefined ? { costUsdEstimate: parsed.total_cost_usd } : {}),
      ...(parsed.modelUsage ? { model: Object.keys(parsed.modelUsage)[0] } : {}),
    });
    return { content: parsed.result, usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens } };
  };
}

/** Project-level backend choice: `<projectRoot>/.inkos/arc-model.json` or env ARC_MODEL_BACKEND. */
export const ArcModelBackendSchema = z.object({
  backend: z.enum(["api", "claude-cli"]).default("api"),
  model: z.string().min(1).optional(),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
}).strict();
export type ArcModelBackend = z.infer<typeof ArcModelBackendSchema>;

export async function loadArcModelBackend(projectRoot: string, env: NodeJS.ProcessEnv = process.env): Promise<ArcModelBackend> {
  const file = await readJsonFile<unknown>(join(projectRoot, ".inkos", "arc-model.json"));
  const base = ArcModelBackendSchema.parse(file ?? {});
  const fromEnv = env.ARC_MODEL_BACKEND;
  if (fromEnv === "api" || fromEnv === "claude-cli") return { ...base, backend: fromEnv };
  return base;
}

export interface ArcModelStatus {
  readonly backend: ArcModelBackend["backend"];
  readonly model: string | null;
  readonly effort: string | null;
  /** api: whether a usable inkos.json model config resolves; claude-cli: whether `claude --version` runs. */
  readonly ready: boolean;
  readonly cli?: { readonly found: boolean; readonly version?: string; readonly error?: string };
  readonly note: string;
}

/**
 * Health check without spending quota: for claude-cli runs `claude --version`
 * (same PATH / scrubbed env the real calls use). Login state is only known on
 * the first real call. For the api backend it only reports whether a config resolves.
 */
export async function probeClaudeCli(options: { command?: string; runner?: CliRunner; timeoutMs?: number } = {}): Promise<{ found: boolean; version?: string; error?: string }> {
  const run = options.runner ?? defaultRunner;
  const cwd = await mkdtemp(join(tmpdir(), "arc-cli-probe-"));
  try {
    const r = await run(options.command ?? "claude", ["--version"], "", { cwd, env: childEnv(), timeoutMs: options.timeoutMs ?? 15_000 });
    if (r.spawnError) return { found: false, error: r.spawnError.code === "ENOENT" ? "claude CLI not found on PATH" : String(r.spawnError.code ?? r.spawnError.message) };
    if (r.code !== 0) return { found: false, error: redactSecretLikeText(r.stderr.trim().slice(0, 200)) || `exit ${r.code}` };
    return { found: true, version: r.stdout.trim().split("\n")[0]!.slice(0, 80) };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

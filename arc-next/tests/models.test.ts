import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { cliEnv, createClaudeCli, estimateClaudeCall } from "../src/engine/models/claude-cli.ts";
import type { ModelCall } from "../src/engine/models/types.ts";
import { classify, ModelError, redact } from "../src/engine/models/errors.ts";
import { estimateTokens, Ledger } from "../src/engine/models/ledger.ts";
import { runProcess, type RunRequest, type RunResult } from "../src/engine/models/process.ts";
import { submitJson } from "../src/engine/models/submit.ts";

let dir: string, ledger: Ledger;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "arc-next-models-")); ledger = new Ledger(join(dir, "q.db"), 100_000); });
afterEach(() => { ledger.close(); rmSync(dir, { recursive: true, force: true }); });

const USAGE = { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 300, cache_read_input_tokens: 70 };
const ok = (extra: object = {}): RunResult => ({ code: 0, stderr: "", ended: "exit", stdout: JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "正文", num_turns: 1, duration_ms: 5, usage: USAGE, modelUsage: { "claude-opus-5-5": {} }, ...extra }) });
const bad = (result: string, extra: object = {}): RunResult => ok({ is_error: true, result, ...extra });
const request = { purpose: "t", system: "系统", prompt: "提示", maxOutputTokens: 1000 };
const claude = (result: RunResult, seen: RunRequest[] = []): ModelCall => createClaudeCli({ ledger, env: { PATH: "/bin" }, runner: async (r) => { seen.push(r); return result; } });

describe("claude CLI adapter", () => {
  it("runs without tools or customizations, passes the schema, and charges actual usage", async () => {
    const seen: RunRequest[] = [];
    const reply = await claude(ok({ structured_output: { a: 1 } }), seen)({ ...request, jsonSchema: { type: "object" } });
    expect(reply).toMatchObject({ text: "正文", structured: { a: 1 }, model: "claude-opus-5-5" });
    const { args, input } = seen[0]!;
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).toEqual(expect.arrayContaining(["--safe-mode", "--strict-mcp-config", "--no-session-persistence", "--json-schema"]));
    expect(args).not.toContain("--bare");
    expect(input).toBe("提示");
    expect(ledger.used()).toBe(400);
  });

  it("drops parent-session and API-key variables and caps output", () => {
    expect(cliEnv({ PATH: "/bin", HOME: "/h", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "x", ANTHROPIC_API_KEY: "x", T3CODE_X: "1" }, 9)).toEqual({ PATH: "/bin", HOME: "/h", CLAUDE_CODE_MAX_OUTPUT_TOKENS: "9" });
  });

  it.each([
    ["Claude usage limit reached", {}, "RATE_LIMITED"], ["nope", { api_error_status: 429 }, "RATE_LIMITED"],
    ["Not logged in · Please run /login", {}, "UNAVAILABLE"], ["nope", { api_error_status: 403 }, "UNAVAILABLE"],
    ["Claude's response exceeded the 200 output token maximum", {}, "OUTPUT_LIMIT"], ["boom", {}, "FAILED"],
  ])("maps %j %j to %s and still charges reported usage", async (text, extra, code) => {
    await expect(claude(bad(text, extra))(request)).rejects.toMatchObject({ code, outcomeUnknown: false });
    expect(ledger.used()).toBe(400);
  });

  it("keeps the full reservation when no usage came back, releases it when the CLI never started", async () => {
    await expect(claude({ code: null, stdout: "", stderr: "", ended: "timeout" })(request)).rejects.toMatchObject({ code: "TIMEOUT", outcomeUnknown: true });
    const held = ledger.used();
    expect(held).toBe(estimateClaudeCall(request));
    await expect(claude({ code: null, stdout: "", stderr: "", ended: "spawn-error", errno: "ENOENT" })(request)).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(ledger.used()).toBe(held);
  });

  it("never puts credentials or emails into errors", async () => {
    const error = await claude(bad("fail Bearer abc.def sk-secret-12345 me@example.com token=zzz"))(request).catch((e: Error) => e as ModelError);
    expect((error as ModelError).message).not.toMatch(/abc\.def|secret|example\.com|zzz/);
    expect(redact("普通错误 42")).toBe("普通错误 42");
    expect(classify("anything", 401)).toBe("UNAVAILABLE");
  });
});

describe("quota cap", () => {
  it("refuses before sending when the worst case does not fit", async () => {
    let sent = 0;
    const small = new Ledger(join(dir, "small.db"), 5_000);
    const call = createClaudeCli({ ledger: small, runner: async () => { sent++; return ok(); } });
    await expect(call(request)).rejects.toMatchObject({ code: "QUOTA_CAP" });
    expect([sent, small.used()]).toEqual([0, 0]);
    small.close();
  });

  it("counts in-flight reservations and closes each call once", () => {
    const a = ledger.reserve("claude", "x", 60_000);
    expect(() => ledger.reserve("agy", "y", 60_000)).toThrow("额度不足");
    ledger.settle(a, { input: 1, output: 2, cacheWrite: 3, cacheRead: 4 }, 1, "ok");
    expect(ledger.used()).toBe(10);
    expect(() => ledger.unknown(a, "again")).toThrow("not open");
    expect(() => ledger.reserve("claude", "x", Number.NaN)).toThrow(RangeError);
  });

  it("holds across processes racing for the same ledger", async () => {
    const script = `import { Ledger } from ${JSON.stringify(new URL("../src/engine/models/ledger.ts", import.meta.url).href)};
      const l = new Ledger(${JSON.stringify(join(dir, "race.db"))}, 1000); let n = 0;
      for (let i = 0; i < 20; i++) { try { l.reserve("p", "race", 30); n++; } catch (e) { if (e.code !== "QUOTA_CAP") throw e; } }
      l.close(); console.log(n);`;
    const runs = await Promise.all(Array.from({ length: 4 }, () => promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], { env: process.env })));
    expect(runs.reduce((n, r) => n + Number(r.stdout), 0)).toBe(33);
  }, 20_000);

  it("estimates Chinese and ASCII text on the high side", () => {
    expect(estimateTokens("林烬踏入青岚宗")).toBeGreaterThanOrEqual(7);
    expect(estimateTokens("")).toBe(0);
  });
});

describe("JSON submission", () => {
  const schema = z.strictObject({ n: z.number() });
  const scripted = (replies: Array<{ text?: string; structured?: unknown } | ModelError>, prompts: string[] = []): ModelCall => async (r) => {
    prompts.push(r.prompt);
    const next = replies.shift()!;
    if (next instanceof ModelError) throw next;
    return { text: "", usage: { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 }, durationMs: 1, turns: 1, model: "m", ...next };
  };

  it("accepts structured output and fenced text", async () => {
    expect(await submitJson(scripted([{ structured: { n: 1 } }]), request, { schema, mode: "schema" })).toMatchObject({ value: { n: 1 }, attempts: 1 });
    expect(await submitJson(scripted([{ text: "好的\n```json\n{\"n\":2}\n```" }]), request, { schema, mode: "text" })).toMatchObject({ value: { n: 2 }, attempts: 1 });
  });

  it("repairs once with the concrete problem, then gives up", async () => {
    const prompts: string[] = [];
    const check = (v: { n: number }) => (v.n < 5 ? ["n 必须不小于 5"] : []);
    expect(await submitJson(scripted([{ structured: { n: 1 } }, { structured: { n: 9 } }], prompts), request, { schema, mode: "schema", check })).toMatchObject({ value: { n: 9 }, attempts: 2, tokens: 4 });
    expect(prompts[1]).toContain("n 必须不小于 5");
    await expect(submitJson(scripted([{ text: "不是" }, { text: "还不是" }]), request, { schema, mode: "text" })).rejects.toMatchObject({ code: "BAD_OUTPUT" });
  });

  it.each(["RATE_LIMITED", "UNAVAILABLE", "TIMEOUT", "QUOTA_CAP", "OUTPUT_LIMIT"] as const)("does not retry %s", async (code) => {
    const prompts: string[] = [];
    await expect(submitJson(scripted([new ModelError(code, "x"), { structured: { n: 1 } }], prompts), request, { schema, mode: "schema" })).rejects.toMatchObject({ code });
    expect(prompts).toHaveLength(1);
  });
});

describe("process runner", () => {
  const base = { env: { PATH: process.env.PATH }, input: "" };
  it("feeds stdin and returns output from an empty directory", async () => {
    const r = await runProcess({ ...base, command: "/bin/sh", args: ["-c", "cat; ls -A | wc -l"], input: "你好\n", timeoutMs: 5000 });
    expect(r).toMatchObject({ code: 0, ended: "exit" });
    expect(r.stdout.replace(/\s+/g, " ").trim()).toBe("你好 0");
  });
  it("kills grandchildren on timeout", async () => {
    const marker = join(dir, "orphan");
    const r = await runProcess({ ...base, command: "/bin/sh", args: ["-c", `(sleep 1; touch '${marker}') & wait`], timeoutMs: 200 });
    expect(r.ended).toBe("timeout");
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(existsSync(marker)).toBe(false);
  });
  it("honours cancel and reports a missing command", async () => {
    const c = new AbortController();
    setTimeout(() => c.abort(), 100);
    expect((await runProcess({ ...base, command: "/bin/sleep", args: ["5"], timeoutMs: 9000, signal: c.signal })).ended).toBe("cancelled");
    expect(await runProcess({ ...base, command: "/no/such/cli", args: [], timeoutMs: 1000 })).toMatchObject({ ended: "spawn-error", errno: "ENOENT" });
  });
});

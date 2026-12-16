import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { childEnv, createClaudeCliCompleter, flattenMessages, loadArcModelBackend, type CliRunner } from "../arc/cli-adapter.js";
import { createInkOSArcModel, resolveArcCompleterForProject } from "../arc/llm-adapter.js";
import { sampleTruth } from "../arc/eval/cases.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true }))); });

function ok(result: string, usage = { input_tokens: 5, output_tokens: 40, cache_creation_input_tokens: 1000, cache_read_input_tokens: 200 }) {
  return JSON.stringify({ type: "result", subtype: "success", is_error: false, result, duration_ms: 1234, total_cost_usd: 0.01, usage, modelUsage: { "claude-opus-5-5": {} } });
}

describe("claude CLI completer (mock subprocess)", () => {
  it("builds a headless, tool-less invocation in an empty cwd with a scrubbed env and maps usage", async () => {
    const seen: Array<{ args: ReadonlyArray<string>; input: string; cwd: string; env: NodeJS.ProcessEnv }> = [];
    const runner: CliRunner = async (_cmd, args, input, o) => { seen.push({ args, input, cwd: o.cwd, env: o.env }); return { code: 0, stdout: ok("# 夜色\n正文"), stderr: "" }; };
    const metas: unknown[] = [];
    const complete = createClaudeCliCompleter({ model: "opus", effort: "medium", runner, onCall: (m) => metas.push(m) });
    const r = await complete([{ role: "system", content: "SYS" }, { role: "user", content: "写第 3 章" }], { temperature: 0.8 });
    expect(r).toEqual({ content: "# 夜色\n正文", usage: { promptTokens: 1205, completionTokens: 40, totalTokens: 1245 } });
    const call = seen[0]!;
    expect(call.args).toEqual(["-p", "--output-format", "json", "--model", "opus", "--effort", "medium", "--tools", "", "--no-session-persistence", "--strict-mcp-config", "--system-prompt", "SYS"]);
    expect(call.input).toBe("写第 3 章");
    expect(call.cwd).toContain("arc-cli-");
    expect(metas).toEqual([{ durationMs: 1234, costUsdEstimate: 0.01, model: "claude-opus-5-5" }]);
  });

  it("scrubs parent agent-session variables but keeps the rest", () => {
    const env = childEnv({ PATH: "/bin", HOME: "/h", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "x", CLAUDE_AGENT_SDK_VERSION: "y", CLAUDE_PID: "1", CLAUDE_EFFORT: "high", T3CODE_CLAUDE_CLI: "z", ANTHROPIC_MODEL: "keep" });
    expect(Object.keys(env).sort()).toEqual(["ANTHROPIC_MODEL", "HOME", "PATH"]);
  });

  it("flattens multi-turn repair conversations", () => {
    expect(flattenMessages([{ role: "system", content: "S" }, { role: "user", content: "A" }, { role: "assistant", content: "B" }, { role: "user", content: "C" }]))
      .toEqual({ system: "S", prompt: "【用户】\nA\n\n【你上一轮的输出】\nB\n\n【用户】\nC" });
  });

  it("maps CLI failures to Arc codes with redacted text", async () => {
    const make = (res: Awaited<ReturnType<CliRunner>>) => createClaudeCliCompleter({ runner: async () => res });
    const msg = [{ role: "user" as const, content: "x" }];
    await expect(make({ code: 1, stdout: "", stderr: "", spawnError: Object.assign(new Error("nope"), { code: "ENOENT" }) })(msg)).rejects.toMatchObject({ code: "ARC_MODEL_UNAVAILABLE" });
    await expect(make({ code: 1, stdout: "", stderr: "Not logged in · Please run /login" })(msg)).rejects.toMatchObject({ code: "ARC_MODEL_UNAVAILABLE" });
    await expect(make({ code: 0, stdout: JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "Claude usage limit reached" }), stderr: "" })(msg)).rejects.toMatchObject({ code: "ARC_MODEL_RATE_LIMITED" });
    await expect(make({ code: null, stdout: "", stderr: "\n[timeout after 10ms]" })(msg)).rejects.toMatchObject({ code: "ARC_MODEL_TIMEOUT" });
    const leaky = make({ code: 1, stdout: "", stderr: "failed with Bearer sk-test-secret-12345" })(msg);
    await expect(leaky).rejects.toMatchObject({ code: "ARC_MODEL_FAILED" });
    await leaky.catch((e: Error) => expect(e.message).not.toContain("sk-test-secret-12345"));
  });

  it("drives the two-step Arc draft through the CLI backend", async () => {
    const replies = ["# 夜色\n林烬在后山练剑。", '{"ops":[{"op":"character.gain","characterId":"linjin","item":"铜钥匙"}],"claims":{"reveals":[],"itemUses":[]},"citedSettingIds":[]}'];
    const runner: CliRunner = async () => ({ code: 0, stdout: ok(replies.shift()!), stderr: "" });
    const model = createInkOSArcModel({ complete: createClaudeCliCompleter({ runner }) });
    const r = await model.draft({ chapter: 3, truth: sampleTruth(), style: { bannedWords: [], notes: [] }, citations: [] }, "要点");
    expect(r.value).toMatchObject({ title: "夜色", ops: [{ op: "character.gain" }] });
    expect(r.usage).toEqual({ input: 2410, output: 80 });
  });
});

describe("model backend selection", () => {
  it("defaults to api; .inkos/arc-model.json or ARC_MODEL_BACKEND selects claude-cli without touching API config", async () => {
    const root = await mkdtemp(join(tmpdir(), "arc-backend-"));
    roots.push(root);
    expect(await loadArcModelBackend(root, {})).toEqual({ backend: "api" });
    expect(await resolveArcCompleterForProject(root, { env: {} })).toBeUndefined();
    expect((await loadArcModelBackend(root, { ARC_MODEL_BACKEND: "claude-cli" })).backend).toBe("claude-cli");
    await mkdir(join(root, ".inkos"), { recursive: true });
    await writeFile(join(root, ".inkos", "arc-model.json"), JSON.stringify({ backend: "claude-cli", model: "sonnet", effort: "low" }));
    expect(await loadArcModelBackend(root, {})).toEqual({ backend: "claude-cli", model: "sonnet", effort: "low" });
    const resolved = await resolveArcCompleterForProject(root, { env: {} });
    expect(resolved?.model).toBe("claude-cli:sonnet");
    expect(await loadArcModelBackend(root, { ARC_MODEL_BACKEND: "api" })).toMatchObject({ backend: "api" });
  });
});

describe("model backend probe (no quota)", () => {
  it("claude-cli: reports reachable version via `claude --version`, or not found", async () => {
    const { probeClaudeCli } = await import("../arc/cli-adapter.js");
    const { probeArcModelBackend } = await import("../arc/llm-adapter.js");
    const seen: ReadonlyArray<string>[] = [];
    const okRunner: CliRunner = async (_c, args) => { seen.push(args); return { code: 0, stdout: "2.1.333 (Claude Code)\n", stderr: "" }; };
    expect(await probeClaudeCli({ runner: okRunner })).toEqual({ found: true, version: "2.1.333 (Claude Code)" });
    expect(seen).toEqual([["--version"]]);
    const missing: CliRunner = async () => ({ code: null, stdout: "", stderr: "", spawnError: Object.assign(new Error("x"), { code: "ENOENT" }) });
    expect(await probeClaudeCli({ runner: missing })).toEqual({ found: false, error: "claude CLI not found on PATH" });
    const root = await mkdtemp(join(tmpdir(), "arc-probe-"));
    roots.push(root);
    const status = await probeArcModelBackend(root, { env: { ARC_MODEL_BACKEND: "claude-cli" }, runner: okRunner });
    expect(status).toMatchObject({ backend: "claude-cli", model: "opus", effort: "medium", ready: true, cli: { found: true } });
    expect(await probeArcModelBackend(root, { env: {} })).toMatchObject({ backend: "api", ready: false, model: null });
  });
});

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface RunResult { code: number | null; stdout: string; stderr: string; ended: "exit" | "timeout" | "cancelled" | "spawn-error"; errno?: string }
export interface RunRequest { command: string; args: readonly string[]; input: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal | undefined }
export type Runner = (request: RunRequest) => Promise<RunResult>;

const MAX_STDOUT = 8 * 1024 * 1024;

/** Run a CLI in an empty temp directory. Timeout, cancel or runaway output kill the whole process group. */
export const runProcess: Runner = async ({ command, args, input, env, timeoutMs, signal }) => {
  if (signal?.aborted) return { code: null, stdout: "", stderr: "", ended: "spawn-error", errno: "ABORTED" };
  const cwd = await mkdtemp(join(tmpdir(), "arc-next-cli-"));
  try {
    return await new Promise<RunResult>((resolve) => {
      const child = spawn(command, [...args], { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      let ended: RunResult["ended"] = "exit";
      let hard: NodeJS.Timeout | undefined;
      const kill = (reason: RunResult["ended"]) => {
        if (ended !== "exit") return;
        ended = reason;
        const send = (s: NodeJS.Signals) => { try { process.kill(-child.pid!, s); } catch { /* already gone */ } };
        send("SIGTERM");
        hard = setTimeout(() => send("SIGKILL"), 2000);
      };
      const timer = setTimeout(() => kill("timeout"), timeoutMs);
      const onAbort = () => kill("cancelled");
      const done = (result: RunResult) => { clearTimeout(timer); clearTimeout(hard); signal?.removeEventListener("abort", onAbort); resolve(result); };
      signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.setEncoding("utf8").on("data", (d: string) => { stdout += d; if (stdout.length > MAX_STDOUT) kill("cancelled"); });
      child.stderr.setEncoding("utf8").on("data", (d: string) => { stderr = (stderr + d).slice(-4000); });
      child.stdin.on("error", () => { /* the child may exit before reading */ });
      child.on("error", (e: NodeJS.ErrnoException) => done({ code: null, stdout, stderr, ended: "spawn-error", errno: e.code ?? "UNKNOWN" }));
      child.on("close", (code) => done({ code, stdout, stderr, ended }));
      child.stdin.end(input);
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};

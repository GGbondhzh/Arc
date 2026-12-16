import { z } from "zod";
import type { ModelCall, ModelRequest } from "./claude-cli.ts";
import { ModelError } from "./errors.ts";
import { usageTotal } from "./ledger.ts";

export type SubmitMode = "schema" | "text";
export interface SubmitResult<T> { value: T; attempts: number; tokens: number; durationMs: number; problems: string[] }

export function parseJsonText(text: string): unknown {
  const body = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1] ?? text;
  const start = body.indexOf("{"), end = body.lastIndexOf("}");
  if (start < 0 || end < start) throw new SyntaxError("没有找到 JSON 对象");
  return JSON.parse(body.slice(start, end + 1));
}

/**
 * Ask for JSON, validate on the host, repair at most once.
 * Only a bad answer is repaired. Rate limits, login problems, timeouts and unknown
 * outcomes propagate immediately: repeating those wastes quota.
 */
export async function submitJson<T>(call: ModelCall, request: Omit<ModelRequest, "jsonSchema">, options: {
  schema: z.ZodType<T>; mode: SubmitMode; /** attempt is 1 or 2. Wishes belong to attempt 1 only; what is still wrong on attempt 2 fails the step. */
  check?: (value: T, attempt: number) => string[];
}): Promise<SubmitResult<T>> {
  const jsonSchema = z.toJSONSchema(options.schema, { target: "draft-7" }) as object;
  const problems: string[] = [];
  let tokens = 0, durationMs = 0, prompt = request.prompt;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const reply = await call({
      ...request, prompt,
      ...(options.mode === "schema" ? { jsonSchema } : { system: `${request.system}\n\n只输出一个 JSON 对象，不要解释。必须符合这个 JSON Schema：\n${JSON.stringify(jsonSchema)}` }),
    });
    tokens += usageTotal(reply.usage);
    durationMs += reply.durationMs;
    let problem: string, raw: unknown;
    try {
      raw = options.mode === "schema" && reply.structured !== undefined ? reply.structured : parseJsonText(reply.text);
      const parsed = options.schema.safeParse(raw);
      if (parsed.success) {
        const failed = options.check?.(parsed.data, attempt) ?? [];
        if (failed.length === 0) return { value: parsed.data, attempts: attempt, tokens, durationMs, problems };
        problem = failed.join("；");
      } else problem = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "根"}: ${i.message}`).join("；");
    } catch (error) { problem = `JSON 无法解析：${(error as Error).message}`; }
    problems.push(problem);
    prompt = `${request.prompt}\n\n【你上一次的输出】\n${raw === undefined ? reply.text : JSON.stringify(raw)}\n\n【问题】\n${problem}\n请输出修正后的完整结果。`;
  }
  throw new ModelError("BAD_OUTPUT", `两次输出都不合格：${problems.join(" | ").slice(0, 600)}`);
}

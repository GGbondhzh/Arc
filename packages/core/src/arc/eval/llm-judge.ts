import { z } from "zod";
import { ArcError } from "../hash.js";
import type { AuditReport } from "../audit.js";
import { parseJsonObject, redactSecretLikeText, toArcModelError, toArcUsage, type ArcTextCompleter } from "../llm-adapter.js";
import type { TokenUsage } from "../trace.js";
import type { ConsistencyCase } from "./cases.js";
import type { ArcJudge, JudgeVerdict } from "./consistency.js";

/**
 * Real LLM judge (second eval layer) on the upstream transport via the Arc
 * model adapter. The judge reads the draft, the relevant truth and the
 * deterministic audit report, and returns { pass, score, rationale } JSON.
 *
 * Honesty rules:
 *  - invalid JSON / schema → one repair retry, then throw ARC_JUDGE_OUTPUT_INVALID;
 *    runConsistencyEval records that as a judge error (case fails, flagged error),
 *    it never becomes a pass;
 *  - transport errors are mapped/redacted (toArcModelError) and also count as errors;
 *  - the judge can only veto: runConsistencyEval requires the assertion layer to pass first.
 */

const VerdictSchema = z.object({
  pass: z.boolean(),
  score: z.number().min(0).max(1),
  rationale: z.string().min(1).max(2000),
}).strict();

export interface LLMJudgeOptions {
  readonly complete: ArcTextCompleter;
  /** Model name for labelling results (no secrets). */
  readonly model?: string;
  readonly onUsage?: (usage: TokenUsage) => void;
}

function truthSummary(c: ConsistencyCase): string {
  const t = c.truth;
  const chars = Object.values(t.characters).map((ch) => `${ch.id}「${ch.name}」知道:${ch.knows.join(",") || "无"} 持有:${ch.inventory.join("、") || "无"}`);
  const secrets = Object.values(t.secrets).map((s) => `${s.id}: ${s.description}`);
  const hooks = Object.values(t.hooks).map((h) => `${h.id}(${h.status}, 最迟第${h.dueByChapter}章): ${h.description}`);
  const lastDay = t.timeline.filter((e) => !e.flashback).reduce((m, e) => Math.max(m, e.day), 0);
  return [`角色：${chars.join("；")}`, `秘密：${secrets.join("；") || "无"}`, `伏笔：${hooks.join("；") || "无"}`, `时间线最晚第 ${lastDay} 天`].join("\n");
}

export function parseJudgeVerdict(text: string): { ok: true; value: JudgeVerdict } | { ok: false; error: string } {
  let raw: unknown;
  try { raw = parseJsonObject(text); } catch (e) { return { ok: false, error: `invalid JSON: ${(e as Error).message}` }; }
  const parsed = VerdictSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  return { ok: true, value: parsed.data };
}

export function createLLMJudge(options: LLMJudgeOptions): ArcJudge {
  const call = async (messages: Parameters<ArcTextCompleter>[0]) => {
    try {
      const r = await options.complete(messages, { temperature: 0 });
      options.onUsage?.(toArcUsage(r.usage));
      return r.content;
    } catch (error) {
      throw toArcModelError(error);
    }
  };
  return {
    name: `llm-judge${options.model ? `:${options.model}` : ""}`,
    async judge(testCase: ConsistencyCase, report: AuditReport): Promise<JudgeVerdict> {
      const findings = report.issues.map((i) => `- ${i.code} [${i.severity}] ${i.message}`).join("\n") || "（无）";
      const messages = [
        {
          role: "system" as const,
          content: "你是长篇小说一致性评审。根据真相文件判断审计结论是否合理：如果草稿确实有人设泄漏、物品凭空出现、时间线倒退、伏笔遗忘、引用失效等问题，审计应当报出；没有问题时不应误报。只输出 JSON：{\"pass\": boolean, \"score\": 0到1之间的小数, \"rationale\": \"一句话理由\"}。pass=true 表示审计结论与草稿的真实情况一致。",
        },
        {
          role: "user" as const,
          content: `【真相文件】\n${truthSummary(testCase)}\n\n【第 ${testCase.draft.chapter} 章草稿】\n${testCase.draft.text}\n\n【草稿声明的真相变更】${JSON.stringify(testCase.draft.ops)}\n\n【确定性审计结论】verdict=${report.verdict}\n${findings}`,
        },
      ];
      const first = await call(messages);
      const a = parseJudgeVerdict(first);
      if (a.ok) return a.value;
      const repair = await call([...messages, { role: "assistant" as const, content: first }, { role: "user" as const, content: `上面的输出不合格：${a.error}。只输出修正后的 JSON。` }]);
      const b = parseJudgeVerdict(repair);
      if (b.ok) return b.value;
      throw new ArcError("ARC_JUDGE_OUTPUT_INVALID", redactSecretLikeText(`judge output invalid after one repair: ${b.error}`));
    },
  };
}

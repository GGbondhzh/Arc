import { z } from "zod";
import { Score, StageChoice } from "../domain.ts";
import { method } from "./define.ts";
import { EvalRun } from "./evals.ts";
import { empty } from "./ids.ts";

export const JudgeIssue = z.strictObject({
  level: z.enum(["must", "better"]), aspect: z.enum(["plot", "character", "dialogue", "prose", "pace"]),
  problem: z.string().trim().min(1).max(200), quote: z.string().min(4).max(200).describe("从正文逐字摘抄"), suggestion: z.string().trim().min(1).max(200).describe("怎么改，具体到这一处"),
});
export const JudgeSample = z.strictObject({
  id: z.int(), title: z.string(), chars: z.int(), writer: z.enum(["claude", "agy", "deepseek", "gemini", "author", "unknown"]),
  score: Score.nullable(),
  judged: z.strictObject({ score: Score, reasons: z.array(z.strictObject({ claim: z.string(), quote: z.string() })), issues: z.array(JudgeIssue), backend: z.string(), runId: z.int() }).nullable(),
});

export const judgeMethods = {
  "judge.samples": method("read", empty, z.strictObject({
    samples: z.array(JudgeSample),
    calibration: z.strictObject({
      labelled: z.int(), compared: z.int(), exact: z.int(), opposite: z.int(), kappa: z.number().nullable(),
      perScore: z.array(z.int()).length(3), confusion: z.array(z.array(z.int()).length(3)).length(3),
      holdout: z.strictObject({ compared: z.int(), exact: z.int(), opposite: z.int(), kappa: z.number().nullable() }),
      ready: z.boolean(), needed: z.string(),
    }),
  }), { refreshOn: ["evals"] }),
  "judge.text": method("read", z.strictObject({ id: z.int() }), z.strictObject({ text: z.string() }), { refreshOn: ["evals"] }),
  "judge.add": method("reversible", z.strictObject({ title: z.string().trim().min(1).max(120), text: z.string().trim().min(200).max(20_000), writer: JudgeSample.shape.writer }), JudgeSample),
  "judge.seed": method("reversible", empty, z.strictObject({ added: z.int() })),
  "judge.label": method("critical", z.strictObject({ id: z.int(), score: Score }), JudgeSample),
  "judge.run": method("external", z.strictObject({ choice: StageChoice }), EvalRun),
} as const;

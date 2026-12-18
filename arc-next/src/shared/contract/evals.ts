import { z } from "zod";
import { EvalGroup, EvalStage, StageChoice } from "../domain.ts";
import { method } from "./define.ts";
import { bookId, empty } from "./ids.ts";

export const EvalRun = z.strictObject({
  id: z.int(), kind: z.enum(["cases", "improve", "judge", "replay"]), status: z.enum(["running", "done", "failed", "stopped"]),
  choice: StageChoice, groups: z.array(EvalGroup), rounds: z.int(),
  tuning: z.int(),
  casesHash: z.string(),
  scripted: z.boolean(),
  passed: z.int(), total: z.int(),
  safetyStable: z.boolean().nullable(),
  tokens: z.int(), costCny: z.number(), error: z.string().nullable(), startedAt: z.string(), endedAt: z.string().nullable(),
});
export type EvalRun = z.infer<typeof EvalRun>;
const EvalResult = z.strictObject({ caseId: z.string(), title: z.string(), group: EvalGroup, stage: EvalStage, round: z.int(), passed: z.boolean(), problems: z.array(z.string()), tokens: z.int(), costCny: z.number(), durationMs: z.int() });

export const evalsMethods = {
  "evals.cases": method("read", empty, z.strictObject({ casesHash: z.string(), cases: z.array(z.strictObject({ id: z.string(), title: z.string(), group: EvalGroup, stage: EvalStage })) })),
  "evals.list": method("read", empty, z.array(EvalRun), { refreshOn: ["evals"] }),
  "evals.get": method("read", z.strictObject({ id: z.int() }), z.strictObject({ run: EvalRun, results: z.array(EvalResult),
    replay: z.array(z.strictObject({ name: z.string(), before: z.string(), after: z.string(), backgroundKept: z.boolean() })).nullable() }), { refreshOn: ["evals"] }),
  "evals.run": method("external", z.strictObject({ groups: z.array(EvalGroup).min(1), rounds: z.int().min(1).max(3), choice: StageChoice }), EvalRun),
  "evals.replay": method("external", z.strictObject({ bookId, chapter: z.int().min(1), choice: StageChoice }), EvalRun),
  "evals.improve": method("external", z.strictObject({ baselineRunId: z.int() }), EvalRun),
  "evals.stop": method("reversible", empty, z.strictObject({ stopping: z.boolean() })),
} as const;

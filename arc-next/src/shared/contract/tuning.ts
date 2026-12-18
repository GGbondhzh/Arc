import { z } from "zod";
import { Patch, Tuning } from "../domain.ts";
import { method } from "./define.ts";
import { empty } from "./ids.ts";

export const TuningVersion = z.strictObject({
  id: z.int(), parent: z.int().nullable(), patch: Patch.nullable(), reason: z.string(), tuning: Tuning,
  status: z.enum(["candidate", "active", "rejected", "inactive"]),
  gate: z.strictObject({ runId: z.int(), baselineRunId: z.int(), problems: z.array(z.string()), fixed: z.array(z.string()), holdoutBefore: z.int(), holdoutAfter: z.int(), holdoutTotal: z.int() }).nullable(),
  scripted: z.boolean(), createdAt: z.string(),
});

export const tuningMethods = {
  "tuning.list": method("read", empty, z.array(TuningVersion), { refreshOn: ["evals"] }),
  "tuning.decide": method("critical", z.strictObject({ id: z.int(), decision: z.enum(["approve", "reject"]) }), TuningVersion),
  "tuning.rollback": method("critical", z.strictObject({ id: z.int() }), TuningVersion),
} as const;

import { z } from "zod";
import { method } from "./define.ts";
import { empty } from "./ids.ts";

export const EngineStatus = z.strictObject({
  schemaVersion: z.int(), sqlite: z.string(), node: z.string(), skills: z.int(), guardsActive: z.boolean(),
  problems: z.array(z.string()),
  quota: z.strictObject({ used: z.number(), cap: z.number(), today: z.number() }),
  apiSpend: z.strictObject({ todayCny: z.number(), totalCny: z.number(), peak: z.boolean() }),
  scripted: z.boolean(),
});

export const engineMethods = {
  "engine.status": method("read", empty, EngineStatus, { refreshOn: ["engine", "jobs", "evals"] }),
} as const;

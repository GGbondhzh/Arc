import { z } from "zod";
import { PreferenceRule, PreferenceStatus } from "../domain.ts";
import { method } from "./define.ts";
import { empty } from "./ids.ts";

export const Preference = z.strictObject({ id: z.int(), rule: PreferenceRule, status: PreferenceStatus, source: z.enum(["author", "edits", "model"]), evidence: z.string(), supersedes: z.int().nullable(), createdAt: z.string() });

export const preferencesMethods = {
  "preferences.list": method("read", empty, z.array(Preference), { refreshOn: ["preferences"] }),
  "preferences.add": method("critical", z.strictObject({ rule: PreferenceRule }), Preference),
  "preferences.decide": method("critical", z.strictObject({ id: z.int(), decision: z.enum(["confirm", "reject"]) }), Preference),
} as const;

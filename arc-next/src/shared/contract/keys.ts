import { z } from "zod";
import { ApiProvider } from "../domain.ts";
import { method } from "./define.ts";
import { empty } from "./ids.ts";

export const KeyStatus = z.strictObject({ deepseek: z.boolean(), gemini: z.boolean() });
export type KeyStatus = z.infer<typeof KeyStatus>;
export const KeyTestErrorKind = z.enum(["invalid_key", "network", "rate_limit", "timeout", "other"]);
export type KeyTestErrorKind = z.infer<typeof KeyTestErrorKind>;
export const KeyTestResult = z.strictObject({
  provider: ApiProvider,
  ok: z.boolean(),
  checkedAt: z.string(),
  latencyMs: z.int().nonnegative(),
  balance: z.string().nullable(),
  costCny: z.number().nonnegative(),
  errorKind: KeyTestErrorKind.nullable(),
  message: z.string(),
});
export type KeyTestResult = z.infer<typeof KeyTestResult>;

export const keysMethods = {
  "keys.status": method("read", empty, KeyStatus, { host: "main", refreshOn: ["keys"] }),
  "keys.set": method("critical", z.strictObject({ provider: ApiProvider, key: z.string().trim().regex(/^[\x21-\x7e]{16,512}$/, "key 格式不对：应是一整串没有空格的英文字符") }), KeyStatus, { host: "main" }),
  "keys.remove": method("critical", z.strictObject({ provider: ApiProvider }), KeyStatus, { host: "main" }),
  "keys.test": method("external", z.strictObject({ provider: ApiProvider }), KeyTestResult, { async: true }),
} as const;

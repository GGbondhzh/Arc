import type { z } from "zod";
import type { Topic } from "./topics.ts";

export type Level = "read" | "reversible" | "external" | "critical";
export type Host = "engine" | "main";
export interface MethodOptions { host?: Host; async?: boolean; refreshOn?: readonly Topic[] }

export interface MethodSpec<L extends Level = Level, I extends z.ZodType = z.ZodType, O extends z.ZodType = z.ZodType, H extends Host = Host, A extends boolean = boolean> {
  level: L; input: I; output: O; host: H; async: A; refreshOn: readonly Topic[];
}

export function method<L extends Level, I extends z.ZodType, O extends z.ZodType, const X extends MethodOptions = {}>(level: L, input: I, output: O, options?: X):
  MethodSpec<L, I, O, X extends { host: "main" } ? "main" : "engine", X extends { async: true } ? true : false> {
  return { level, input, output, host: (options?.host ?? "engine") as never, async: (options?.async ?? false) as never, refreshOn: options?.refreshOn ?? [] };
}

export type MethodGroup<P extends string> = { readonly [K in `${P}.${string}`]: MethodSpec };

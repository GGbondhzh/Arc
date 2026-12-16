import { z } from "zod";

/** Every renderer request is validated in the main process before it reaches the engine. */
export const requests = {
  "engine.status": { input: z.strictObject({}), output: z.strictObject({
    schemaVersion: z.int(), sqlite: z.string(), node: z.string(), skills: z.int(), guardsActive: z.boolean(),
    quota: z.strictObject({ used: z.number(), cap: z.number() }),
  }) },
} as const;

export type Method = keyof typeof requests;
export type Input<M extends Method> = z.infer<(typeof requests)[M]["input"]>;
export type Output<M extends Method> = z.infer<(typeof requests)[M]["output"]>;
export const isMethod = (value: unknown): value is Method => typeof value === "string" && Object.hasOwn(requests, value);

export type EngineRequest = { id: number; method: Method; input: unknown };
export type EngineReply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };
export interface ArcApi { request<M extends Method>(method: M, input: Input<M>): Promise<Output<M>> }

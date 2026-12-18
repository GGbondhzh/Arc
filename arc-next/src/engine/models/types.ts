import type { Usage } from "./ledger.ts";

export interface ModelRequest {
  purpose: string; system: string; prompt: string;
  jsonSchema?: object;
  maxOutputTokens: number; timeoutMs?: number; signal?: AbortSignal;
}
export interface ModelReply { text: string; structured?: unknown; usage: Usage; durationMs: number; turns: number; model: string; costMicro?: number }
export type ModelCall = (request: ModelRequest) => Promise<ModelReply>;
export interface Backend { name: string; call: ModelCall; estimate: (request: ModelRequest) => number; estimateMicro?: (request: ModelRequest) => number }

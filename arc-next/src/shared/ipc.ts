import type { ApiProvider } from "./domain.ts";
import type { ChangeEvent, KeyStatus, Method, Result } from "./contract/index.ts";

export * from "./contract/index.ts";
export type { ChapterDraft, Change, ProposalContent } from "./domain.ts";

export type EngineRequest = { id: number; method: Method; input: unknown };
export type KeyMessage = { keys: KeyStatus } | { keyReply: number; key: string | null; error?: string };
export type EngineMessage = { ready: true } | { event: ChangeEvent } | { keyRequest: number; provider: ApiProvider } | ({ id: number } & Result<unknown>);

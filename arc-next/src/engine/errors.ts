import type { ArcFailure, ErrorCode } from "../shared/ipc.ts";

export class ArcError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;
  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "ArcError";
    this.code = code;
    this.details = details;
  }
}

export function toFailure(error: unknown): ArcFailure {
  if (error instanceof ArcError) return { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  return { code: "INTERNAL", message: `引擎内部错误：${error instanceof Error ? error.message : String(error)}` };
}

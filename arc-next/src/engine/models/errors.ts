export type ModelErrorCode =
  | "QUOTA_CAP" | "BUDGET" | "RATE_LIMITED" | "UNAVAILABLE" | "TIMEOUT" | "CANCELLED"
  | "OUTPUT_LIMIT" | "BAD_OUTPUT" | "FAILED";

export class ModelError extends Error {
  readonly code: ModelErrorCode;
  readonly outcomeUnknown: boolean;
  readonly charged: number;
  readonly costMicro: number;
  constructor(code: ModelErrorCode, message: string, options: { outcomeUnknown?: boolean; charged?: number; costMicro?: number } = {}) {
    super(message);
    this.name = "ModelError";
    this.code = code;
    this.outcomeUnknown = options.outcomeUnknown ?? false;
    this.charged = options.charged ?? 0;
    this.costMicro = options.costMicro ?? 0;
  }
}

export const STOP_ALL: ReadonlySet<ModelErrorCode> = new Set(["QUOTA_CAP", "BUDGET", "RATE_LIMITED", "UNAVAILABLE"]);

export function redact(text: string): string {
  return text
    .replace(/Bearer\s+\S+/gi, "[REDACTED]")
    .replace(/\bAIza[\w-]{10,}/g, "[REDACTED]").replace(/\bAQ\.[\w-]{10,}/g, "[REDACTED]")
    .replace(/\b(sk|key|token)-[\w-]{6,}/gi, "[REDACTED]")
    .replace(/\b(api[_-]?key|authorization|cookie|token)\s*[=:]\s*\S+/gi, "[REDACTED]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[EMAIL]");
}

export function classify(text: string, status?: number | null): ModelErrorCode {
  if (status === 429 || /usage limit|session limit|weekly limit|rate.?limit|too many requests|\b429\b|quota|hit your limit/i.test(text)) return "RATE_LIMITED";
  if (status === 401 || status === 403 || /not logged in|\/login|authenticat|unauthori[sz]ed|\b40[13]\b/i.test(text)) return "UNAVAILABLE";
  if (/output token maximum/i.test(text)) return "OUTPUT_LIMIT";
  return "FAILED";
}

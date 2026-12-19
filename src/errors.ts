export type RadarErrorCode = "INVALID" | "NOT_FOUND" | "CONFLICT";

export class RadarError extends Error {
  readonly code: RadarErrorCode;
  readonly details: Record<string, unknown> | undefined;
  constructor(code: RadarErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "RadarError";
    this.code = code;
    this.details = details;
  }
}

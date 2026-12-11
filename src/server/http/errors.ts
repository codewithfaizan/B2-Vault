/**
 * Application error model. Every failure crossing the HTTP boundary becomes an AppError
 * with a stable machine code, an HTTP status and an actionable, non-sensitive message.
 */

export const ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  INVALID_STATE: 409,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  DUPLICATE: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  UNPROCESSABLE: 422,
  RATE_LIMITED: 429,
  SERVICE_UNAVAILABLE: 503,
  INTERNAL: 500,
  // AI-specific (controlled "AI unavailable" states — the rest of the app keeps working)
  AI_DISABLED: 503,
  AI_NOT_CONFIGURED: 503,
  AI_INVALID_KEY: 503,
  AI_POLICY_VIOLATION: 503,
  AI_CONSENT_REQUIRED: 403,
  AI_QUOTA_EXHAUSTED: 429,
  AI_RATE_LIMITED: 429,
  AI_MODEL_UNAVAILABLE: 503,
  AI_TIMEOUT: 504,
  AI_INVALID_RESPONSE: 502,
  AI_MALFORMED_JSON: 502,
  AI_UNEXPECTED_RESPONSE: 502,
  AI_BLOCKED: 422,
  AI_INPUT_TOO_LARGE: 413,
  AI_CANCELLED: 499,
  AI_DUPLICATE_IN_FLIGHT: 409,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export class AppError extends Error {
  readonly status: number;
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AppError";
    this.status = ERROR_STATUS[code];
  }

  /** Errors that a retry might fix (used by the job runner). */
  get retryable(): boolean {
    return (
      this.code === "SERVICE_UNAVAILABLE" ||
      this.code === "AI_RATE_LIMITED" ||
      this.code === "AI_MODEL_UNAVAILABLE" ||
      this.code === "AI_TIMEOUT" ||
      this.code === "INTERNAL"
    );
  }
}

export const notFound = (what: string) => new AppError("NOT_FOUND", `${what} not found`);
export const invalid = (message: string, details?: unknown) =>
  new AppError("VALIDATION_ERROR", message, details);
export const conflict = (message: string, details?: unknown) => new AppError("CONFLICT", message, details);
export const invalidState = (message: string, details?: unknown) =>
  new AppError("INVALID_STATE", message, details);

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

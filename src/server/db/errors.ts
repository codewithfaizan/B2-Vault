import { AppError } from "@/server/http/errors";

/**
 * Maps database/driver failures to AppErrors without leaking SQL or connection strings.
 * Prisma known-request errors carry a `code` (e.g. P2002); driver errors carry Node/pg codes.
 */
export function mapDbError(e: unknown, context?: { duplicateMessage?: string }): AppError | undefined {
  if (!e || typeof e !== "object") return undefined;
  const err = e as { code?: unknown; name?: unknown; message?: unknown; meta?: unknown; cause?: unknown };
  const code = typeof err.code === "string" ? err.code : undefined;

  switch (code) {
    case "P2002":
    case "23505":
      return new AppError(
        "DUPLICATE",
        context?.duplicateMessage ?? "A record with these values already exists",
      );
    case "P2025":
      return new AppError("NOT_FOUND", "Record not found");
    case "P2003":
    case "23503":
      return new AppError("VALIDATION_ERROR", "Referenced record does not exist");
    case "23514":
      return new AppError("VALIDATION_ERROR", "Value violates a database constraint");
    case "P1001":
    case "P1002":
    case "P1017":
    case "ECONNREFUSED":
    case "ECONNRESET":
    case "ETIMEDOUT":
    case "ENOTFOUND":
    case "57P01": // admin_shutdown
    case "57P03": // cannot_connect_now
    case "53300": // too_many_connections
      return new AppError(
        "SERVICE_UNAVAILABLE",
        "Database is unavailable. Please retry shortly.",
        undefined,
        {
          cause: e,
        },
      );
  }

  const message = typeof err.message === "string" ? err.message : "";
  if (
    /ECONNREFUSED|Can't reach database|connect ETIMEDOUT|Connection terminated|timeout exceeded when trying to connect/i.test(
      message,
    )
  ) {
    return new AppError("SERVICE_UNAVAILABLE", "Database is unavailable. Please retry shortly.", undefined, {
      cause: e,
    });
  }
  if (err.cause) return mapDbError(err.cause, context);
  return undefined;
}

export function isUniqueViolation(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "P2002" || code === "23505";
}

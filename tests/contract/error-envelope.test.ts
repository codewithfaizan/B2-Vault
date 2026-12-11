/**
 * Contract tests for the HTTP error envelope every API failure uses:
 * { error: { code, message, details, requestId } } with a stable status per code.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError, ERROR_STATUS } from "@/server/http/errors";
import { errorResponse } from "@/server/http/route";
import { createLogger } from "@/server/observability/logger";

const log = createLogger({ service: "contract-test" });

const envelope = z.object({
  error: z.object({
    code: z.string(),
    message: z.string().min(1),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});

describe("error envelope", () => {
  it("serialises AppErrors with their status, code and request id", async () => {
    const res = errorResponse(new AppError("NOT_FOUND", "Exam not found"), "req-1", log);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-request-id")).toBe("req-1");
    const body = envelope.parse(await res.json());
    expect(body.error).toMatchObject({ code: "NOT_FOUND", message: "Exam not found", requestId: "req-1" });
  });

  it("maps Zod errors to VALIDATION_ERROR with field details", async () => {
    const zerr = z.object({ name: z.string() }).safeParse({}).error!;
    const res = errorResponse(zerr, "req-2", log);
    expect(res.status).toBe(400);
    const body = envelope.parse(await res.json());
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details).toBeTruthy();
  });

  it("hides unexpected errors behind a generic INTERNAL message", async () => {
    const res = errorResponse(new Error("db password is hunter2"), "req-3", log);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("hunter2");
    expect(envelope.parse(JSON.parse(text)).error.code).toBe("INTERNAL");
  });

  it("adds Retry-After to rate-limited responses", () => {
    const res = errorResponse(
      new AppError("RATE_LIMITED", "Slow down", { retryAfterSeconds: 12.2 }),
      "r",
      log,
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("13");
  });

  it("keeps the documented status for key codes", () => {
    expect(ERROR_STATUS).toMatchObject({
      VALIDATION_ERROR: 400,
      UNAUTHENTICATED: 401,
      FORBIDDEN: 403,
      NOT_FOUND: 404,
      CONFLICT: 409,
      INVALID_STATE: 409,
      PAYLOAD_TOO_LARGE: 413,
      RATE_LIMITED: 429,
      AI_CONSENT_REQUIRED: 403,
      INTERNAL: 500,
    });
  });
});

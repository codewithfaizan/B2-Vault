import { randomUUID } from "node:crypto";
import { type z, ZodError } from "zod";
import { getEnv } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { mapDbError } from "@/server/db/errors";
import {
  readSessionToken,
  serializeSessionCookie,
  validateSession,
  type AuthUser,
} from "@/server/auth/session";
import { logger, type Logger } from "@/server/observability/logger";
import { AppError, isAppError } from "./errors";

const MAX_JSON_BYTES = 1024 * 1024;

export interface RouteContext<TParams, TBody, TQuery> {
  request: Request;
  params: TParams;
  body: TBody;
  query: TQuery;
  requestId: string;
  log: Logger;
  /** Adds a Set-Cookie header to the response. */
  setCookie(cookie: string): void;
  /** True when the app is served over HTTPS (cookie Secure flag). */
  secure: boolean;
}

interface RouteOptions<TParams, TBody, TQuery> {
  params?: z.ZodType<TParams>;
  body?: z.ZodType<TBody>;
  query?: z.ZodType<TQuery>;
  /** Success status for non-Response results (default 200; undefined result → 204). */
  status?: number;
  /** Same-origin check for mutations (default true). Disable only for bearer-token endpoints. */
  csrf?: boolean;
}

type NextRouteContext = { params: Promise<Record<string, string | string[] | undefined>> };
type NextHandler = (request: Request, context: NextRouteContext) => Promise<Response>;

export function authedRoute<TParams = Record<string, never>, TBody = undefined, TQuery = undefined>(
  opts: RouteOptions<TParams, TBody, TQuery>,
  handler: (ctx: RouteContext<TParams, TBody, TQuery> & { user: AuthUser }) => Promise<unknown>,
): NextHandler {
  return buildHandler(opts, "required", (ctx, user) => handler({ ...ctx, user: user! }));
}

export function publicRoute<TParams = Record<string, never>, TBody = undefined, TQuery = undefined>(
  opts: RouteOptions<TParams, TBody, TQuery>,
  handler: (ctx: RouteContext<TParams, TBody, TQuery> & { user: AuthUser | null }) => Promise<unknown>,
): NextHandler {
  return buildHandler(opts, "optional", (ctx, user) => handler({ ...ctx, user }));
}

function isSecure(request: Request): boolean {
  try {
    return new URL(request.url).protocol === "https:" || getEnv().APP_URL.startsWith("https:");
  } catch {
    return false;
  }
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) throw new AppError("FORBIDDEN", "Missing Origin header on state-changing request");
  const allowed = new Set<string>();
  try {
    allowed.add(new URL(request.url).origin);
  } catch {
    /* ignore */
  }
  const fwdHost = request.headers.get("x-forwarded-host");
  if (fwdHost) allowed.add(`${request.headers.get("x-forwarded-proto") ?? "https"}://${fwdHost}`);
  allowed.add(new URL(getEnv().APP_URL).origin);
  if (!allowed.has(origin)) throw new AppError("FORBIDDEN", "Cross-origin request rejected");
}

async function readJsonBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new AppError("UNSUPPORTED_MEDIA_TYPE", "Expected Content-Type: application/json");
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_JSON_BYTES) throw new AppError("PAYLOAD_TOO_LARGE", "Request body too large");
  const text = await request.text();
  if (text.length > MAX_JSON_BYTES) throw new AppError("PAYLOAD_TOO_LARGE", "Request body too large");
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("VALIDATION_ERROR", "Request body is not valid JSON");
  }
}

export function zodDetails(e: ZodError) {
  return e.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
}

export function errorResponse(e: unknown, requestId: string, log: Logger): Response {
  let err: AppError;
  if (isAppError(e)) err = e;
  else if (e instanceof ZodError) err = new AppError("VALIDATION_ERROR", "Invalid request", zodDetails(e));
  else err = mapDbError(e) ?? new AppError("INTERNAL", "Something went wrong. Please try again.");

  if (err.status >= 500) log.error("request failed", { code: err.code, error: e });
  else log.debug("request rejected", { code: err.code });

  const headers: Record<string, string> = { "Cache-Control": "no-store", "x-request-id": requestId };
  const retryAfter = (err.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
  if (err.status === 429 && typeof retryAfter === "number")
    headers["Retry-After"] = String(Math.ceil(retryAfter));
  return Response.json(
    { error: { code: err.code, message: err.message, details: err.details, requestId } },
    { status: err.status, headers },
  );
}

function buildHandler<TParams, TBody, TQuery>(
  opts: RouteOptions<TParams, TBody, TQuery>,
  authMode: "required" | "optional",
  run: (ctx: RouteContext<TParams, TBody, TQuery>, user: AuthUser | null) => Promise<unknown>,
): NextHandler {
  return async (request, context) => {
    const requestId = request.headers.get("x-request-id")?.slice(0, 64) || randomUUID();
    const log = logger.child({ requestId, method: request.method, path: safePath(request.url) });
    const cookies: string[] = [];
    try {
      const method = request.method.toUpperCase();
      const mutating = !["GET", "HEAD", "OPTIONS"].includes(method);
      if (mutating && opts.csrf !== false) assertSameOrigin(request);

      const secure = isSecure(request);
      let user: AuthUser | null = null;
      const token = readSessionToken(request.headers.get("cookie"));
      if (token) {
        const session = await validateSession(getDb(), token);
        if (session) {
          user = session.user;
          if (session.refreshed) cookies.push(serializeSessionCookie(token, session.expiresAt, secure));
        }
      }
      if (authMode === "required" && !user) throw new AppError("UNAUTHENTICATED", "Please sign in");

      const rawParams = (await context?.params) ?? {};
      const params = (opts.params ? opts.params.parse(rawParams) : rawParams) as TParams;
      const query = (
        opts.query ? opts.query.parse(Object.fromEntries(new URL(request.url).searchParams)) : undefined
      ) as TQuery;
      const body = (opts.body ? opts.body.parse(await readJsonBody(request)) : undefined) as TBody;

      const result = await run(
        { request, params, body, query, requestId, log, secure, setCookie: (c) => cookies.push(c) },
        user,
      );

      let response: Response;
      if (result instanceof Response) response = result;
      else if (result === undefined) response = new Response(null, { status: 204 });
      else response = Response.json({ data: result }, { status: opts.status ?? 200 });

      response.headers.set("x-request-id", requestId);
      if (!response.headers.has("Cache-Control")) response.headers.set("Cache-Control", "no-store");
      for (const c of cookies) response.headers.append("Set-Cookie", c);
      return response;
    } catch (e) {
      const res = errorResponse(e, requestId, log);
      for (const c of cookies) res.headers.append("Set-Cookie", c);
      return res;
    }
  };
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "?";
  }
}

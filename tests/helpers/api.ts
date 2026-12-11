import { randomUUID } from "node:crypto";

export const BASE = "http://localhost:3000";

type Handler = (
  req: Request,
  ctx: { params: Promise<Record<string, string | string[] | undefined>> },
) => Promise<Response>;

export interface CallOptions {
  method?: string;
  path?: string;
  body?: unknown;
  cookie?: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
  origin?: string | null;
  headers?: Record<string, string>;
  rawBody?: BodyInit;
}

export interface CallResult<T = unknown> {
  status: number;
  body: T;
  headers: Headers;
  setCookies: string[];
}

/** Invokes a Next.js route handler directly, like the framework would. */
export async function call<T = unknown>(handler: Handler, opts: CallOptions = {}): Promise<CallResult<T>> {
  const method = opts.method ?? "GET";
  const url = new URL(opts.path ?? "/api/test", BASE);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const headers = new Headers(opts.headers);
  if (opts.cookie) headers.set("cookie", opts.cookie);
  if (method !== "GET" && opts.origin !== null) headers.set("origin", opts.origin ?? BASE);
  let body: BodyInit | undefined = opts.rawBody;
  if (opts.body !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(opts.body);
  }
  const res = await handler(new Request(url, { method, headers, body }), {
    params: Promise.resolve(opts.params ?? {}),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: (text ? JSON.parse(text) : undefined) as T,
    headers: res.headers,
    setCookies: res.headers.getSetCookie(),
  };
}

export function cookieFrom(setCookies: string[]): string {
  return setCookies.map((c) => c.split(";")[0]).join("; ");
}

export function uniqueEmail(prefix = "user"): string {
  return `${prefix}-${randomUUID().slice(0, 8)}@example.com`;
}

export function futureDate(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

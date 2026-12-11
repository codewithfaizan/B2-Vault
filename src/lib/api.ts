/**
 * Browser-side client for the app's own JSON API (same origin, session cookie). The Gemini key
 * and every AI call stay on the server; the browser only ever talks to /api/*.
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
  get isAiUnavailable(): boolean {
    return this.code.startsWith("AI_") && this.code !== "AI_CONSENT_REQUIRED";
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

export function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query))
    if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

export async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; query?: Query; form?: FormData; signal?: AbortSignal } = {},
): Promise<T> {
  const init: RequestInit = {
    method: opts.method ?? (opts.body !== undefined || opts.form ? "POST" : "GET"),
    credentials: "same-origin",
    signal: opts.signal,
    headers: opts.form ? undefined : { "content-type": "application/json", accept: "application/json" },
    body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  };
  let res: Response;
  try {
    res = await fetch(withQuery(path, opts.query), init);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(0, "NETWORK_ERROR", "The app server could not be reached. Check that it is running.");
  }
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { code: string; message: string; details?: unknown; requestId?: string };
  } | null;
  if (!res.ok || !json || json.error) {
    const e = json?.error;
    const issues = Array.isArray(e?.details) ? (e.details as Array<{ path?: string; message?: string }>) : [];
    const first = issues[0];
    const detail =
      e?.code === "VALIDATION_ERROR" && first?.message
        ? `${first.path ? `${first.path}: ` : ""}${first.message}`
        : null;
    throw new ApiError(
      res.status,
      e?.code ?? "HTTP_ERROR",
      detail ?? e?.message ?? `Request failed (${res.status})`,
      e?.details,
      e?.requestId,
    );
  }
  return json.data as T;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong";
}

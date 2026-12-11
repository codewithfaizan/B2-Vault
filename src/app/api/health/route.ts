import { APP_VERSION } from "@/server/modules/health/service";

/**
 * Liveness: the process is up. Deliberately independent of config and dependencies.
 * Reading the request (x-request-id) also keeps this handler out of build-time prerendering.
 */
export async function GET(request: Request) {
  return Response.json(
    {
      status: "ok",
      service: "personal-ai-workspace",
      version: APP_VERSION,
      appEnv: process.env.APP_ENV ?? "local",
      requestId: request.headers.get("x-request-id") ?? undefined,
      time: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

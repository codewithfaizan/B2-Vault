import { getReadiness } from "@/server/modules/health/service";
import "@/server/modules/health/register-checks";

/** Readiness: config valid and dependencies reachable. 503 when any check fails. */
export async function GET(request: Request) {
  const readiness = await getReadiness();
  return Response.json(
    { ...readiness, requestId: request.headers.get("x-request-id") ?? undefined },
    { status: readiness.status === "fail" ? 503 : 200, headers: { "Cache-Control": "no-store" } },
  );
}

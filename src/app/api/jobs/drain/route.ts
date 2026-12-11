import { createHash, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/server/config/env";
import { AppError } from "@/server/http/errors";
import { publicRoute } from "@/server/http/route";
import { drainJobs } from "@/server/jobs/drain";

/**
 * Bounded queue drain for serverless deployments, called by Vercel Cron (GET) or an external
 * scheduler (POST) with `Authorization: Bearer $CRON_SECRET`. Disabled when no secret is set.
 */
function authorize(request: Request) {
  const secret = getEnv().CRON_SECRET;
  if (!secret) throw new AppError("NOT_FOUND", "Not found");
  const header = request.headers.get("authorization") ?? "";
  const digest = (s: string) => createHash("sha256").update(s).digest();
  if (!timingSafeEqual(digest(header), digest(`Bearer ${secret}`))) {
    throw new AppError("UNAUTHENTICATED", "Invalid drain credentials");
  }
}

async function drain(request: Request) {
  authorize(request);
  const result = await drainJobs({ budgetMs: 50_000, maxJobs: 25 });
  return result;
}

export const GET = publicRoute({ csrf: false }, async ({ request }) => drain(request));
export const POST = publicRoute({ csrf: false }, async ({ request }) => drain(request));

import "server-only";
import type { DbOrTx } from "@/server/db/client";
import { AppError } from "./errors";

/**
 * Per-user limits for expensive or sensitive operations. Counting uses the audit log (each of
 * these actions writes exactly one audit event), so limits survive restarts and work across
 * serverless instances without extra infrastructure. AI calls have their own quotas
 * (server/ai/policy.ts) and sign-in has its own throttle (server/auth/service.ts).
 */
export const RATE_LIMITS = {
  "document.upload": { limit: 120, windowMs: 60 * 60_000, label: "uploads" },
  "import.markdown": { limit: 30, windowMs: 60 * 60_000, label: "imports" },
  "export.markdown": { limit: 30, windowMs: 60 * 60_000, label: "exports" },
  "export.vault_sync": { limit: 60, windowMs: 60 * 60_000, label: "vault syncs" },
  "account.export": { limit: 5, windowMs: 60 * 60_000, label: "account exports" },
  "account.delete_failed": { limit: 5, windowMs: 15 * 60_000, label: "failed deletion attempts" },
  "agent.run.start": { limit: 60, windowMs: 60 * 60_000, label: "workflow runs" },
  "assessment.create": { limit: 120, windowMs: 60 * 60_000, label: "new assessments" },
} as const;

export type RateLimitedAction = keyof typeof RATE_LIMITS;

export async function enforceRateLimit(db: DbOrTx, userId: string, action: RateLimitedAction): Promise<void> {
  const { limit, windowMs, label } = RATE_LIMITS[action];
  const since = new Date(Date.now() - windowMs);
  const recent = await db.auditEvent.findMany({
    where: { userId, action, createdAt: { gte: since } },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
    take: limit,
  });
  if (recent.length < limit) return;
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((recent[0]!.createdAt.getTime() + windowMs - Date.now()) / 1000),
  );
  const minutes = Math.ceil(retryAfterSeconds / 60);
  throw new AppError(
    "RATE_LIMITED",
    `Too many ${label} in a short time. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    { retryAfterSeconds },
  );
}

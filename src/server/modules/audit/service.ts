import { createHash } from "node:crypto";
import type { ActorType, Prisma } from "@/generated/prisma/client";
import type { DbOrTx } from "@/server/db/client";
import { logger } from "@/server/observability/logger";

export interface AuditInput {
  userId?: string | null;
  actorType?: ActorType;
  action: string;
  resourceType?: string;
  resourceId?: string;
  subjectKey?: string;
  /** Non-sensitive metadata only (ids, counts, codes). Never content, prompts or answers. */
  metadata?: Record<string, string | number | boolean | null | string[]>;
}

export function subjectKeyFor(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex").slice(0, 32);
}

export async function audit(db: DbOrTx, input: AuditInput): Promise<void> {
  await db.auditEvent.create({
    data: {
      userId: input.userId ?? null,
      actorType: input.actorType ?? "USER",
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      subjectKey: input.subjectKey,
      metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
    },
  });
}

/** Best-effort variant for paths where auditing must never break the main operation. */
export async function auditSafe(db: DbOrTx, input: AuditInput): Promise<void> {
  try {
    await audit(db, input);
  } catch (e) {
    logger.warn("audit write failed", { action: input.action, error: e });
  }
}

export async function countRecentEvents(
  db: DbOrTx,
  action: string,
  subjectKey: string,
  windowMs: number,
): Promise<number> {
  return db.auditEvent.count({
    where: { action, subjectKey, createdAt: { gte: new Date(Date.now() - windowMs) } },
  });
}

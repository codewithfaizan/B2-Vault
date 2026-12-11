import "server-only";
import { strToU8, zipSync, type Zippable } from "fflate";
import { ACCOUNT_EXPORT_FORMAT, type AuditEventDto, type DeleteAccountInput } from "@/contracts/account";
import { verifyPassword } from "@/server/auth/password";
import type { Db, DbOrTx } from "@/server/db/client";
import { buildExport, EXPORT_ROOT } from "@/server/domain/obsidian";
import { AppError, notFound } from "@/server/http/errors";
import { enforceRateLimit } from "@/server/http/rate-limit";
import { audit, subjectKeyFor } from "@/server/modules/audit/service";
import { collectExport } from "@/server/modules/obsidian/service";
import { logger } from "@/server/observability/logger";
import type { StoragePort } from "@/server/storage";

const README = `Personal AI Workspace — account export
=====================================

account.json   Everything stored about you, as JSON (format ${ACCOUNT_EXPORT_FORMAT}).
               Not included: your password hash, session tokens, and search chunks
               (they are re-created from the original files).
documents/     The original files you uploaded.
markdown/      Your notes, exam pages and roadmaps as Obsidian-ready Markdown.
`;

/** Filename-safe version of a user-supplied name for use inside the zip. */
function safeName(name: string): string {
  return (
    name
      .replace(/[^\p{L}\p{N}._ -]+/gu, "_")
      .replace(/^\.+/, "_")
      .slice(0, 120) || "file"
  );
}

/** Collects every row that belongs to the user. Secrets are excluded explicitly. */
export async function collectAccountData(db: DbOrTx, userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      displayName: true,
      aiConsentAt: true,
      aiConsentVersion: true,
      createdAt: true,
    },
  });
  if (!user) throw notFound("Account");
  const w = { where: { userId } };
  const [
    profile,
    exams,
    subjects,
    topics,
    prerequisites,
    documents,
    plans,
    planVersions,
    tasks,
    studySessions,
    assessments,
    questions,
    attempts,
    progress,
    notes,
    noteVersions,
    memory,
    chatThreads,
    chatMessages,
    jobs,
    aiRequests,
    aiUsage,
    auditEvents,
  ] = await Promise.all([
    db.learnerProfile.findUnique({ where: { userId } }),
    db.exam.findMany(w),
    db.subject.findMany(w),
    db.syllabusTopic.findMany(w),
    db.topicPrerequisite.findMany(w),
    db.document.findMany(w),
    db.studyPlan.findMany(w),
    db.studyPlanVersion.findMany(w),
    db.studyTask.findMany(w),
    db.studySession.findMany(w),
    db.assessment.findMany(w),
    db.question.findMany(w),
    db.attempt.findMany(w),
    db.progressRecord.findMany(w),
    db.note.findMany(w),
    db.noteVersion.findMany(w),
    db.memoryItem.findMany(w),
    db.chatThread.findMany(w),
    db.chatMessage.findMany(w),
    db.agentJob.findMany({ ...w, include: { steps: true } }),
    db.aIRequest.findMany(w),
    db.aIUsageEvent.findMany(w),
    db.auditEvent.findMany(w),
  ]);
  return {
    format: ACCOUNT_EXPORT_FORMAT,
    exportedAt: new Date().toISOString(),
    user,
    profile,
    exams,
    subjects,
    topics,
    prerequisites,
    documents,
    plans,
    planVersions,
    tasks,
    studySessions,
    assessments,
    questions,
    attempts,
    progress,
    notes,
    noteVersions,
    memory,
    chatThreads,
    chatMessages,
    jobs: jobs.map(({ lockedBy: _l, lockedUntil: _u, ...j }) => j),
    aiRequests,
    aiUsage,
    auditEvents,
  };
}

/** GDPR-style portability export: one zip with JSON data, original files and Markdown. */
export async function exportAccount(db: Db, storage: StoragePort, userId: string): Promise<Uint8Array> {
  await enforceRateLimit(db, userId, "account.export");
  const data = await collectAccountData(db, userId);
  const tree: Zippable = { "README.txt": strToU8(README) };
  const missing: string[] = [];
  for (const d of data.documents) {
    try {
      tree[`documents/${d.id}-${safeName(d.originalFilename)}`] = await storage.get(d.storageKey);
    } catch (e) {
      logger.warn("account export: document file unavailable", { documentId: d.id, error: e });
      missing.push(d.id);
    }
  }
  for (const f of buildExport(await collectExport(db, userId)))
    tree[`markdown/${EXPORT_ROOT}/${f.path}`] = strToU8(f.content);
  tree["account.json"] = strToU8(JSON.stringify({ ...data, missingDocumentFiles: missing }, null, 2));
  await audit(db, {
    userId,
    action: "account.export",
    metadata: { documents: data.documents.length, missingFiles: missing.length },
  });
  return zipSync(tree, { level: 6 });
}

/**
 * Permanently deletes the account. The database rows go first (cascade) so the account is gone
 * even if file storage is briefly unavailable; stored files are then removed best-effort and any
 * leftovers are logged by id for manual cleanup. The audit record keeps no personal data.
 */
export async function deleteAccount(
  db: Db,
  storage: StoragePort,
  userId: string,
  input: DeleteAccountInput,
): Promise<void> {
  await enforceRateLimit(db, userId, "account.delete_failed");
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, passwordHash: true },
  });
  if (!user) throw notFound("Account");
  if (!(await verifyPassword(input.password, user.passwordHash))) {
    await audit(db, { userId, action: "account.delete_failed" });
    throw new AppError("FORBIDDEN", "The password is incorrect");
  }
  const docs = await db.document.findMany({ where: { userId }, select: { id: true, storageKey: true } });
  await db.user.delete({ where: { id: userId } });

  let storageFailures = 0;
  for (const d of docs) {
    try {
      await storage.delete(d.storageKey);
    } catch (e) {
      storageFailures++;
      logger.error("account deletion: stored file not removed", { documentId: d.id, error: e });
    }
  }
  await audit(db, {
    userId: null,
    actorType: "USER",
    action: "account.delete",
    subjectKey: subjectKeyFor(user.email),
    metadata: { documents: docs.length, storageFailures },
  });
}

export async function listAuditEvents(
  db: DbOrTx,
  userId: string,
  q: { limit: number; before?: string },
): Promise<AuditEventDto[]> {
  const rows = await db.auditEvent.findMany({
    where: { userId, ...(q.before ? { createdAt: { lt: new Date(q.before) } } : {}) },
    orderBy: { createdAt: "desc" },
    take: q.limit,
  });
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    actorType: r.actorType,
    resourceType: r.resourceType,
    resourceId: r.resourceId,
    metadata: (r.metadata as Record<string, unknown>) ?? {},
    createdAt: r.createdAt.toISOString(),
  }));
}

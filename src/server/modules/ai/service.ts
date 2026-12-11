import "server-only";
import { AI_CONSENT_VERSION, type AiState, type AiStatusDto } from "@/contracts/ai";
import { activeCooldown, consentAccepted, runAiTask, usageWindow } from "@/server/ai/gateway";
import { resolveAiConfig } from "@/server/ai/policy";
import { connectivityCheckTask } from "@/server/ai/tasks/connectivity-check";
import type { Env } from "@/server/config/env";
import type { Db } from "@/server/db/client";
import type { Logger } from "@/server/observability/logger";
import { audit } from "@/server/modules/audit/service";

export async function getAiStatus(db: Db, env: Env, userId: string): Promise<AiStatusDto> {
  const cfg = resolveAiConfig(env);
  const [user, usage] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { aiConsentAt: true, aiConsentVersion: true },
    }),
    usageWindow(db, userId),
  ]);
  const cooldown = cfg.status === "enabled" && cfg.provider ? await activeCooldown(db, cfg.provider) : null;

  let state: AiState;
  let message = cfg.reason;
  if (cfg.status !== "enabled") state = cfg.status;
  else if (cooldown) {
    state = cooldown.code === "AI_QUOTA_EXHAUSTED" ? "quota_exhausted" : "rate_limited";
    message =
      state === "quota_exhausted"
        ? "The Gemini free-tier quota is used up. AI features are paused; everything else keeps working."
        : "The Gemini free-tier rate limit was reached. AI features resume shortly.";
  } else if (
    usage.userRequests24h >= env.AI_USER_MAX_REQUESTS_PER_DAY ||
    usage.projectRequests24h >= env.AI_PROJECT_MAX_REQUESTS_PER_DAY
  ) {
    state = "quota_exhausted";
    message = "The daily AI request budget for this workspace is used up.";
  } else state = "available";

  const accepted = consentAccepted(user);
  return {
    state,
    available: state === "available",
    provider: cfg.provider,
    model: cfg.model,
    billingMode: "free_only",
    message,
    consent: {
      required: !accepted,
      accepted,
      version: AI_CONSENT_VERSION,
      acceptedAt: accepted ? (user.aiConsentAt?.toISOString() ?? null) : null,
    },
    usage: {
      userRequests24h: usage.userRequests24h,
      userDailyLimit: env.AI_USER_MAX_REQUESTS_PER_DAY,
      projectRequests24h: usage.projectRequests24h,
      projectDailyLimit: env.AI_PROJECT_MAX_REQUESTS_PER_DAY,
      userTokens24h: usage.userTokens24h,
    },
    retryAfter: cooldown?.until.toISOString() ?? null,
  };
}

export async function grantConsent(db: Db, userId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { aiConsentAt: new Date(), aiConsentVersion: AI_CONSENT_VERSION },
    });
    await audit(tx, {
      userId,
      action: "ai.consent.granted",
      resourceType: "User",
      resourceId: userId,
      metadata: { version: AI_CONSENT_VERSION },
    });
  });
}

export async function revokeConsent(db: Db, userId: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { aiConsentAt: null, aiConsentVersion: null } });
    await audit(tx, { userId, action: "ai.consent.revoked", resourceType: "User", resourceId: userId });
  });
}

/** User-initiated connection test: one tiny, non-personal request. */
export async function testAiConnection(
  db: Db,
  userId: string,
  opts: { signal?: AbortSignal; log?: Logger } = {},
) {
  const r = await runAiTask(connectivityCheckTask, {}, { db, userId, signal: opts.signal, log: opts.log });
  await audit(db, { userId, action: "ai.connection_test", metadata: { provider: r.provider } });
  return { ok: true as const, provider: r.provider, model: r.model, aiRequestId: r.aiRequestId };
}

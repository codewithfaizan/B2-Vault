import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { AI_CONSENT_VERSION } from "@/contracts/ai";
import type { Prisma } from "@/generated/prisma/client";
import { getEnv, type Env } from "@/server/config/env";
import type { Db } from "@/server/db/client";
import { isAppError, type AppError } from "@/server/http/errors";
import { logger as rootLogger, type Logger } from "@/server/observability/logger";
import { canonicalJson } from "@/server/domain/canonical";
import { parseModelJson } from "./json";
import { resolveAiConfig } from "./policy";
import { getAiProvider } from "./provider";
import { aiError, type AiProvider, type AiTask, type TokenUsage } from "./types";

export interface AiRunContext {
  db: Db;
  userId: string;
  signal?: AbortSignal;
  log?: Logger;
  env?: Env;
}

export interface AiRunResult<O> {
  output: O;
  aiRequestId: string | null;
  cached: boolean;
  provider: "gemini" | "mock";
  model: string;
  usage: TokenUsage | null;
}

/** Provider-reported limits pause further calls so the app does not hammer an exhausted quota. */
const DEFAULT_COOLDOWN_SECONDS: Record<string, number> = { AI_RATE_LIMITED: 60, AI_QUOTA_EXHAUSTED: 3600 };
const COOLDOWN_CODES = Object.keys(DEFAULT_COOLDOWN_SECONDS);
/** Requests that reached (or are reaching) the provider count against quotas; local rejections do not. */
const counted: Prisma.AIRequestWhereInput = { status: { in: ["PENDING", "SUCCEEDED", "FAILED"] } };

export function consentAccepted(user: {
  aiConsentAt: Date | null;
  aiConsentVersion: string | null;
}): boolean {
  return user.aiConsentAt !== null && user.aiConsentVersion === AI_CONSENT_VERSION;
}

/** Personal content is only sent after the user accepted the current disclosure version. */
export async function requireAiConsent(db: Db, userId: string): Promise<void> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { aiConsentAt: true, aiConsentVersion: true },
  });
  if (!user || !consentAccepted(user)) {
    throw aiError("AI_CONSENT_REQUIRED", "Review and accept the AI disclosure before using AI features", {
      version: AI_CONSENT_VERSION,
    });
  }
}

/** Fails fast with a controlled error when AI is not usable. Non-AI features are unaffected. */
export function requireAiEnabled(env: Env): AiProvider {
  const cfg = resolveAiConfig(env);
  const provider = getAiProvider(env);
  if (provider) return provider;
  if (cfg.status === "disabled") throw aiError("AI_DISABLED", cfg.reason ?? "AI features are turned off");
  if (cfg.status === "policy_violation")
    throw aiError("AI_POLICY_VIOLATION", cfg.reason ?? "AI policy violation");
  throw aiError("AI_NOT_CONFIGURED", cfg.reason ?? "AI is not configured");
}

/** JSON Schema for structured output; drops keywords the API does not need (regex patterns, $schema). */
export function toResponseSchema(schema: z.ZodType): Record<string, unknown> {
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        if (k === "$schema" || k === "pattern") continue;
        out[k] = strip(v);
      }
      return out;
    }
    return node;
  };
  return strip(z.toJSONSchema(schema, { unrepresentable: "any" })) as Record<string, unknown>;
}

export interface CooldownState {
  code: "AI_RATE_LIMITED" | "AI_QUOTA_EXHAUSTED";
  until: Date;
}

export async function activeCooldown(db: Db | Prisma.TransactionClient, provider: string, now = new Date()) {
  const recent = await db.aIRequest.findFirst({
    where: {
      provider,
      status: "FAILED",
      errorCode: { in: COOLDOWN_CODES },
      completedAt: { gte: new Date(now.getTime() - 24 * 3600_000) },
    },
    orderBy: { completedAt: "desc" },
    select: { errorCode: true, completedAt: true, result: true },
  });
  if (!recent?.completedAt || !recent.errorCode) return null;
  // A success after the limit means the limit has lifted.
  const laterSuccess = await db.aIRequest.count({
    where: { provider, status: "SUCCEEDED", completedAt: { gt: recent.completedAt } },
  });
  if (laterSuccess > 0) return null;
  const hinted = (recent.result as { retryAfterSeconds?: unknown } | null)?.retryAfterSeconds;
  const seconds =
    typeof hinted === "number" && hinted > 0 ? hinted : DEFAULT_COOLDOWN_SECONDS[recent.errorCode]!;
  const until = new Date(recent.completedAt.getTime() + seconds * 1000);
  return until > now ? ({ code: recent.errorCode, until } as CooldownState) : null;
}

export async function usageWindow(db: Db, userId: string, now = new Date()) {
  const dayAgo = new Date(now.getTime() - 24 * 3600_000);
  const [userRequests24h, projectRequests24h, tokens] = await Promise.all([
    db.aIRequest.count({ where: { userId, createdAt: { gte: dayAgo }, ...counted } }),
    db.aIRequest.count({ where: { createdAt: { gte: dayAgo }, ...counted } }),
    db.aIUsageEvent.aggregate({ where: { userId, createdAt: { gte: dayAgo } }, _sum: { totalTokens: true } }),
  ]);
  return { userRequests24h, projectRequests24h, userTokens24h: tokens._sum.totalTokens ?? 0 };
}

/**
 * Runs a typed AI task: policy → input validation → consent → size limit → cache/dedupe →
 * atomic quota reservation → provider call (timeout, cancellation) → JSON + schema + semantic
 * validation → usage accounting. Prompts and responses are never logged.
 */
export async function runAiTask<I, O>(
  task: AiTask<I, O>,
  rawInput: unknown,
  ctx: AiRunContext,
): Promise<AiRunResult<O>> {
  const env = ctx.env ?? getEnv();
  const log = (ctx.log ?? rootLogger).child({ ai: task.operation });
  const provider = requireAiEnabled(env);
  const input = task.input.parse(rawInput);

  if (task.personalData) await requireAiConsent(ctx.db, ctx.userId);

  const prompt = task.buildPrompt(input);
  const inputChars = task.system.length + prompt.length;
  if (inputChars > env.AI_MAX_INPUT_CHARS) {
    throw aiError(
      "AI_INPUT_TOO_LARGE",
      "This request is too large for the AI. Narrow it down and try again.",
      {
        inputChars,
        maxChars: env.AI_MAX_INPUT_CHARS,
      },
    );
  }

  const dedupeKey = createHash("sha256")
    .update(
      [
        ctx.userId,
        task.operation,
        task.promptVersion,
        provider.name,
        provider.model,
        canonicalJson(input),
      ].join("\u0000"),
    )
    .digest("hex");

  if (task.cacheTtlSeconds) {
    const hit = await ctx.db.aIRequest.findFirst({
      where: {
        dedupeKey,
        status: "SUCCEEDED",
        completedAt: { gte: new Date(Date.now() - task.cacheTtlSeconds * 1000) },
      },
      orderBy: { completedAt: "desc" },
      select: { id: true, result: true },
    });
    const parsed = hit ? task.output.safeParse(hit.result) : null;
    if (hit && parsed?.success) {
      return {
        output: parsed.data,
        aiRequestId: hit.id,
        cached: true,
        provider: provider.name,
        model: provider.model,
        usage: null,
      };
    }
  }

  const request = await reserve(ctx.db, env, {
    userId: ctx.userId,
    operation: task.operation,
    provider: provider.name,
    model: provider.model,
    promptVersion: task.promptVersion,
    dedupeKey,
    inputChars,
  });

  const started = Date.now();
  let usage: TokenUsage | null = null;
  try {
    const signals = [AbortSignal.timeout(env.AI_REQUEST_TIMEOUT_MS)];
    if (ctx.signal) signals.push(ctx.signal);
    const signal = AbortSignal.any(signals);
    const result = await withAbort(
      provider.generate(
        {
          operation: task.operation,
          system: task.system,
          prompt,
          jsonSchema: toResponseSchema(task.output),
          maxOutputTokens: task.maxOutputTokens,
          temperature: task.temperature,
          mockOutput: () => task.mock(input),
        },
        { signal, timeoutMs: env.AI_REQUEST_TIMEOUT_MS },
      ),
      signal,
      ctx.signal,
    );
    usage = result.usage;

    const json = parseModelJson(result.text);
    if (json === undefined)
      throw aiError("AI_MALFORMED_JSON", "The AI returned a response that could not be read");
    const parsed = task.output.safeParse(json);
    if (!parsed.success) {
      throw aiError("AI_INVALID_RESPONSE", "The AI response did not match the expected format", {
        issues: parsed.error.issues.slice(0, 5).map((i) => ({ path: i.path.join("."), code: i.code })),
      });
    }
    const problems = task.validate?.(parsed.data, input) ?? [];
    if (problems.length) {
      throw aiError("AI_INVALID_RESPONSE", "The AI response failed validation", {
        problems: problems.slice(0, 5),
      });
    }

    await finish(ctx.db, request.id, ctx.userId, provider, {
      status: "SUCCEEDED",
      latencyMs: Date.now() - started,
      usage,
      result: task.cacheTtlSeconds ? (parsed.data as Prisma.InputJsonValue) : undefined,
    });
    log.info("ai request succeeded", { aiRequestId: request.id, latencyMs: Date.now() - started, ...usage });
    return {
      output: parsed.data,
      aiRequestId: request.id,
      cached: false,
      provider: provider.name,
      model: provider.model,
      usage,
    };
  } catch (e) {
    const err: AppError = isAppError(e)
      ? e
      : aiError("AI_UNEXPECTED_RESPONSE", "The AI request failed unexpectedly", undefined, e);
    const retryAfterSeconds = (err.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    await finish(ctx.db, request.id, ctx.userId, provider, {
      status: "FAILED",
      errorCode: err.code,
      latencyMs: Date.now() - started,
      usage,
      result: retryAfterSeconds ? { retryAfterSeconds } : undefined,
    }).catch((finishErr: unknown) => log.error("failed to record ai failure", { error: String(finishErr) }));
    log.warn("ai request failed", {
      aiRequestId: request.id,
      code: err.code,
      latencyMs: Date.now() - started,
    });
    throw err;
  }
}

/** Enforces the deadline even if a provider ignores its abort signal. */
async function withAbort<T>(p: Promise<T>, signal: AbortSignal, userSignal?: AbortSignal): Promise<T> {
  if (signal.aborted) throw abortError(userSignal);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError(userSignal));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function abortError(userSignal?: AbortSignal): AppError {
  return userSignal?.aborted
    ? aiError("AI_CANCELLED", "The AI request was cancelled")
    : aiError("AI_TIMEOUT", "The AI service took too long to respond");
}

/**
 * Atomic quota reservation: a transaction-scoped advisory lock serialises the checks and the
 * insert of the PENDING row, so concurrent requests cannot overshoot the limits.
 */
async function reserve(
  db: Db,
  env: Env,
  r: {
    userId: string;
    operation: string;
    provider: string;
    model: string;
    promptVersion: string;
    dedupeKey: string;
    inputChars: number;
  },
) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('paw:ai-quota'))`;
    const now = Date.now();

    const cooldown = await activeCooldown(tx, r.provider, new Date(now));
    if (cooldown) {
      const seconds = Math.max(1, Math.ceil((cooldown.until.getTime() - now) / 1000));
      throw aiError(
        cooldown.code,
        cooldown.code === "AI_QUOTA_EXHAUSTED"
          ? "The Gemini free-tier quota is used up. AI features are paused; everything else keeps working."
          : "The Gemini free-tier rate limit was reached. Please wait a moment and try again.",
        { retryAfterSeconds: seconds, retryAt: cooldown.until.toISOString() },
      );
    }

    const inFlight = await tx.aIRequest.count({
      where: {
        dedupeKey: r.dedupeKey,
        status: "PENDING",
        createdAt: { gte: new Date(now - env.AI_REQUEST_TIMEOUT_MS - 30_000) },
      },
    });
    if (inFlight > 0) throw aiError("AI_DUPLICATE_IN_FLIGHT", "The same AI request is already running");

    const minuteAgo = new Date(now - 60_000);
    const dayAgo = new Date(now - 24 * 3600_000);
    const [pMin, pDay, uMin, uDay] = await Promise.all([
      tx.aIRequest.count({ where: { createdAt: { gte: minuteAgo }, ...counted } }),
      tx.aIRequest.count({ where: { createdAt: { gte: dayAgo }, ...counted } }),
      tx.aIRequest.count({ where: { userId: r.userId, createdAt: { gte: minuteAgo }, ...counted } }),
      tx.aIRequest.count({ where: { userId: r.userId, createdAt: { gte: dayAgo }, ...counted } }),
    ]);
    if (pDay >= env.AI_PROJECT_MAX_REQUESTS_PER_DAY || uDay >= env.AI_USER_MAX_REQUESTS_PER_DAY) {
      throw aiError(
        "AI_QUOTA_EXHAUSTED",
        "The daily AI request budget for this workspace is used up. AI features resume within 24 hours; everything else keeps working.",
        { scope: uDay >= env.AI_USER_MAX_REQUESTS_PER_DAY ? "user" : "project", window: "24h" },
      );
    }
    if (pMin >= env.AI_PROJECT_MAX_REQUESTS_PER_MINUTE || uMin >= env.AI_USER_MAX_REQUESTS_PER_MINUTE) {
      throw aiError("AI_RATE_LIMITED", "Too many AI requests in the last minute. Please wait a moment.", {
        retryAfterSeconds: 60,
        scope: uMin >= env.AI_USER_MAX_REQUESTS_PER_MINUTE ? "user" : "project",
      });
    }

    return tx.aIRequest.create({
      data: {
        userId: r.userId,
        operation: r.operation,
        provider: r.provider,
        model: r.model,
        promptVersion: r.promptVersion,
        dedupeKey: r.dedupeKey,
        inputChars: r.inputChars,
        status: "PENDING",
      },
      select: { id: true },
    });
  });
}

async function finish(
  db: Db,
  id: string,
  userId: string,
  provider: AiProvider,
  f: {
    status: "SUCCEEDED" | "FAILED";
    errorCode?: string;
    latencyMs: number;
    usage: TokenUsage | null;
    result?: Prisma.InputJsonValue;
  },
) {
  await db.$transaction([
    db.aIRequest.update({
      where: { id },
      data: {
        status: f.status,
        errorCode: f.errorCode ?? null,
        latencyMs: f.latencyMs,
        completedAt: new Date(),
        ...(f.result !== undefined ? { result: f.result } : {}),
      },
    }),
    ...(f.usage
      ? [
          db.aIUsageEvent.create({
            data: { aiRequestId: id, userId, provider: provider.name, model: provider.model, ...f.usage },
          }),
        ]
      : []),
  ]);
}

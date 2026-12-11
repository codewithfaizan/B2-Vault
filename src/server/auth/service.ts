import type { LoginInput, MeDto, RegisterInput } from "@/contracts/auth";
import { AI_CONSENT_VERSION } from "@/contracts/ai";
import type { Env } from "@/server/config/env";
import type { Db } from "@/server/db/client";
import { isUniqueViolation } from "@/server/db/errors";
import { AppError } from "@/server/http/errors";
import { audit, countRecentEvents, subjectKeyFor } from "@/server/modules/audit/service";
import { burnPasswordCheck, hashPassword, verifyPassword } from "./password";
import { createSession, type AuthUser } from "./session";

export const LOGIN_FAILURE_LIMIT = 10;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;

export function registrationAllowed(
  env: Pick<Env, "APP_ENV" | "ALLOWED_REGISTRATION_EMAILS">,
  email: string,
) {
  if (env.APP_ENV === "local" || env.APP_ENV === "test") {
    return env.ALLOWED_REGISTRATION_EMAILS.length === 0 || env.ALLOWED_REGISTRATION_EMAILS.includes(email);
  }
  // Deployed environments: closed unless explicitly allow-listed (protects data and AI quota).
  return env.ALLOWED_REGISTRATION_EMAILS.includes(email);
}

export async function register(
  db: Db,
  env: Pick<Env, "APP_ENV" | "ALLOWED_REGISTRATION_EMAILS">,
  input: RegisterInput,
): Promise<{ user: AuthUser; token: string; expiresAt: Date }> {
  if (!registrationAllowed(env, input.email)) {
    throw new AppError("FORBIDDEN", "Registration is not open for this email address");
  }
  const passwordHash = await hashPassword(input.password);
  try {
    return await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email: input.email, passwordHash, displayName: input.displayName, profile: { create: {} } },
        select: { id: true, email: true, displayName: true, aiConsentAt: true, aiConsentVersion: true },
      });
      const session = await createSession(tx, user.id);
      await audit(tx, {
        userId: user.id,
        action: "auth.register",
        resourceType: "User",
        resourceId: user.id,
      });
      return { user, ...session };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("DUPLICATE", "An account with this email already exists");
    throw e;
  }
}

export async function login(
  db: Db,
  input: LoginInput,
): Promise<{ user: AuthUser; token: string; expiresAt: Date }> {
  const subjectKey = subjectKeyFor(input.email);
  const recentFailures = await countRecentEvents(
    db,
    "auth.login_failed",
    subjectKey,
    LOGIN_FAILURE_WINDOW_MS,
  );
  if (recentFailures >= LOGIN_FAILURE_LIMIT) {
    throw new AppError("RATE_LIMITED", "Too many failed sign-in attempts. Try again in 15 minutes.");
  }
  const user = await db.user.findUnique({ where: { email: input.email } });
  const ok = user
    ? await verifyPassword(input.password, user.passwordHash)
    : (await burnPasswordCheck(input.password), false);
  if (!user || !ok) {
    await audit(db, { userId: user?.id ?? null, action: "auth.login_failed", subjectKey });
    throw new AppError("UNAUTHENTICATED", "Email or password is incorrect");
  }
  const session = await createSession(db, user.id);
  await audit(db, { userId: user.id, action: "auth.login", resourceType: "User", resourceId: user.id });
  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      aiConsentAt: user.aiConsentAt,
      aiConsentVersion: user.aiConsentVersion,
    },
    ...session,
  };
}

export function toMeDto(user: AuthUser): MeDto {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    aiConsent: {
      accepted: user.aiConsentAt !== null && user.aiConsentVersion === AI_CONSENT_VERSION,
      version: user.aiConsentVersion,
      acceptedAt: user.aiConsentAt?.toISOString() ?? null,
    },
  };
}

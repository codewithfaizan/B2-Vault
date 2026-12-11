import { createHash, randomBytes } from "node:crypto";
import type { DbOrTx } from "@/server/db/client";

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

export function sessionCookieName(secure: boolean): string {
  // __Host- prefix (Secure, Path=/, no Domain) on HTTPS deployments.
  return secure ? "__Host-paw_session" : "paw_session";
}
export const SESSION_COOKIE_NAMES = ["__Host-paw_session", "paw_session"] as const;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  aiConsentAt: Date | null;
  aiConsentVersion: string | null;
}

export async function createSession(db: DbOrTx, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  return { token, expiresAt };
}

/**
 * Resolves a session token to its user. Sliding expiry: sessions used more than a day after
 * their last refresh get a new expiry (the caller re-sets the cookie when `refreshed`).
 */
export async function validateSession(
  db: DbOrTx,
  token: string | undefined,
): Promise<{ user: AuthUser; expiresAt: Date; refreshed: boolean } | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: {
      user: {
        select: { id: true, email: true, displayName: true, aiConsentAt: true, aiConsentVersion: true },
      },
    },
  });
  if (!session) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() <= now) {
    await db.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  if (now - session.lastUsedAt.getTime() > REFRESH_AFTER_MS) {
    const expiresAt = new Date(now + SESSION_TTL_MS);
    await db.session.update({ where: { id: session.id }, data: { lastUsedAt: new Date(now), expiresAt } });
    return { user: session.user, expiresAt, refreshed: true };
  }
  return { user: session.user, expiresAt: session.expiresAt, refreshed: false };
}

export async function deleteSession(db: DbOrTx, token: string | undefined): Promise<void> {
  if (!token) return;
  await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

export function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return undefined;
}

export function readSessionToken(cookieHeader: string | null): string | undefined {
  for (const name of SESSION_COOKIE_NAMES) {
    const v = readCookie(cookieHeader, name);
    if (v) return v;
  }
  return undefined;
}

export function serializeSessionCookie(token: string, expiresAt: Date, secure: boolean): string {
  const attrs = [
    `${sessionCookieName(secure)}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Expires=${expiresAt.toUTCString()}`,
  ];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

export function serializeClearedSessionCookies(secure: boolean): string[] {
  return SESSION_COOKIE_NAMES.filter((n) => secure || !n.startsWith("__Host-")).map(
    (n) => `${n}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${n.startsWith("__Host-") ? "; Secure" : ""}`,
  );
}

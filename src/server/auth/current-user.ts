import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/server/db/client";
import { SESSION_COOKIE_NAMES, validateSession, type AuthUser } from "./session";

/**
 * Resolves the signed-in user for Server Components. Must be called inside a <Suspense>
 * boundary (Cache Components). Route handlers use the request-based wrapper instead.
 */
export async function getPageUser(): Promise<AuthUser | null> {
  const store = await cookies();
  for (const name of SESSION_COOKIE_NAMES) {
    const token = store.get(name)?.value;
    if (token) {
      const session = await validateSession(getDb(), token);
      if (session) return session.user;
    }
  }
  return null;
}

export async function requirePageUser(): Promise<AuthUser> {
  const user = await getPageUser();
  if (!user) redirect("/login");
  return user;
}

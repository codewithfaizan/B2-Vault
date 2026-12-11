import { deleteSession, readSessionToken, serializeClearedSessionCookies } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { publicRoute } from "@/server/http/route";
import { auditSafe } from "@/server/modules/audit/service";

export const POST = publicRoute({}, async ({ request, user, setCookie, secure }) => {
  await deleteSession(getDb(), readSessionToken(request.headers.get("cookie")));
  if (user) await auditSafe(getDb(), { userId: user.id, action: "auth.logout" });
  for (const c of serializeClearedSessionCookies(secure)) setCookie(c);
  return undefined;
});

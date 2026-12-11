import { deleteAccountInput } from "@/contracts/account";
import { serializeClearedSessionCookies } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { deleteAccount } from "@/server/modules/account/service";
import { getStorage } from "@/server/storage";

/** Permanently deletes the signed-in account and all its data (password + typed confirmation). */
export const DELETE = authedRoute({ body: deleteAccountInput }, async ({ user, body, setCookie, secure }) => {
  await deleteAccount(getDb(), getStorage(), user.id, body);
  for (const c of serializeClearedSessionCookies(secure)) setCookie(c);
});

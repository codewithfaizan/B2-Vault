import { loginInput } from "@/contracts/auth";
import { login, toMeDto } from "@/server/auth/service";
import { serializeSessionCookie } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { publicRoute } from "@/server/http/route";

export const POST = publicRoute({ body: loginInput }, async ({ body, setCookie, secure }) => {
  const { user, token, expiresAt } = await login(getDb(), body);
  setCookie(serializeSessionCookie(token, expiresAt, secure));
  return toMeDto(user);
});

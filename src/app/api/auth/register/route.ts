import { registerInput } from "@/contracts/auth";
import { register, toMeDto } from "@/server/auth/service";
import { serializeSessionCookie } from "@/server/auth/session";
import { getEnv } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { publicRoute } from "@/server/http/route";

export const POST = publicRoute({ body: registerInput, status: 201 }, async ({ body, setCookie, secure }) => {
  const { user, token, expiresAt } = await register(getDb(), getEnv(), body);
  setCookie(serializeSessionCookie(token, expiresAt, secure));
  return toMeDto(user);
});

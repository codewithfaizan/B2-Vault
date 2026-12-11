import { aiConsentInput } from "@/contracts/ai";
import { getEnv } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { getAiStatus, grantConsent, revokeConsent } from "@/server/modules/ai/service";

/** Accept the current AI disclosure (the body must name the version the user saw). */
export const POST = authedRoute({ body: aiConsentInput }, async ({ user }) => {
  await grantConsent(getDb(), user.id);
  return getAiStatus(getDb(), getEnv(), user.id);
});

/** Withdraw consent. Personal content is no longer sent; non-AI features are unaffected. */
export const DELETE = authedRoute({}, async ({ user }) => {
  await revokeConsent(getDb(), user.id);
  return getAiStatus(getDb(), getEnv(), user.id);
});

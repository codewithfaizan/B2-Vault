import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { testAiConnection } from "@/server/modules/ai/service";

/** User-initiated connection test: sends one tiny, non-personal request (counts against the quota). */
export const POST = authedRoute({}, async ({ user, request, log }) =>
  testAiConnection(getDb(), user.id, { signal: request.signal, log }),
);

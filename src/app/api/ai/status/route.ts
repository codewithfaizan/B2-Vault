import { getEnv } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { getAiStatus } from "@/server/modules/ai/service";

export const GET = authedRoute({}, async ({ user }) => getAiStatus(getDb(), getEnv(), user.id));

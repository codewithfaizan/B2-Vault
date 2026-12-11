import { listSessionsQuery, startSessionInput } from "@/contracts/study";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { listSessions, startSession } from "@/server/modules/study/service";

export const GET = authedRoute({ query: listSessionsQuery }, async ({ user, query }) =>
  listSessions(getDb(), user.id, query),
);

export const POST = authedRoute({ body: startSessionInput, status: 201 }, async ({ user, body }) =>
  startSession(getDb(), user.id, body),
);

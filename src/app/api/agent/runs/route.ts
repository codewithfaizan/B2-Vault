import { listAgentRunsQuery, startAgentRunInput } from "@/contracts/agent";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { listRuns, startRun } from "@/server/modules/agent/service";

export const GET = authedRoute({ query: listAgentRunsQuery }, async ({ user, query }) =>
  listRuns(getDb(), user.id, query.limit),
);

/** Start a workflow as a background job (202). Progress, cancel and retry use /api/jobs/:id. */
export const POST = authedRoute({ body: startAgentRunInput }, async ({ user, body }) => {
  const r = await startRun(getDb(), user.id, body);
  return Response.json({ data: r.run }, { status: r.created ? 202 : 200 });
});

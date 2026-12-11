import { listJobsQuery } from "@/contracts/jobs";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { listJobs } from "@/server/modules/jobs/service";

export const GET = authedRoute({ query: listJobsQuery }, async ({ user, query }) =>
  listJobs(getDb(), user.id, query),
);

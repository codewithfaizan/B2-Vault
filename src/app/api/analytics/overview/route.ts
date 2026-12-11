import { z } from "zod";
import { uuid } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { getOverview } from "@/server/modules/analytics/service";

/** Progress overview: tasks, study minutes, mastery by subject, weak topics, assessment trend. */
export const GET = authedRoute({ query: z.object({ examId: uuid.optional() }) }, async ({ user, query }) =>
  getOverview(getDb(), user.id, query.examId),
);

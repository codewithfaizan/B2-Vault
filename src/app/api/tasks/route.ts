import { listTasksQuery } from "@/contracts/planning";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { listTasks } from "@/server/modules/planning/service";

/** Agenda: tasks from active plans (defaults to today; `includeOverdue=true` adds missed tasks). */
export const GET = authedRoute({ query: listTasksQuery }, async ({ user, query }) =>
  listTasks(getDb(), user.id, query),
);

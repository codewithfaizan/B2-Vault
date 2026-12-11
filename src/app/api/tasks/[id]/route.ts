import { idParams } from "@/contracts/common";
import { updateTaskInput } from "@/contracts/planning";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { updateTask } from "@/server/modules/planning/service";

/** Mark a task done / skipped / pending (idempotent). */
export const PATCH = authedRoute(
  { params: idParams, body: updateTaskInput },
  async ({ user, params, body }) => updateTask(getDb(), user.id, params.id, body),
);

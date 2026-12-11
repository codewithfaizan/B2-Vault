import { idParams } from "@/contracts/common";
import { updateExamInput } from "@/contracts/exams";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { deleteExam, getExam, updateExam } from "@/server/modules/exams/service";
import { onExamDateChanged } from "@/server/modules/planning/service";

export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  getExam(getDb(), user.id, params.id),
);

export const PATCH = authedRoute(
  { params: idParams, body: updateExamInput },
  async ({ user, params, body }) => {
    const result = await updateExam(getDb(), user.id, params.id, body);
    // A new exam date invalidates the schedule: re-plan (new immutable version) if a plan exists.
    if (result.targetDateChanged) await onExamDateChanged(getDb(), user.id, params.id);
    return result;
  },
);

export const DELETE = authedRoute({ params: idParams }, async ({ user, params }) => {
  await deleteExam(getDb(), user.id, params.id);
  return undefined;
});

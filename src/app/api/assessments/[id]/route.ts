import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { deleteAssessment, getAssessment } from "@/server/modules/assessments/service";

/** Answers (correct option, model answer) are revealed only after the first submission. */
export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  getAssessment(getDb(), user.id, params.id),
);

export const DELETE = authedRoute({ params: idParams }, async ({ user, params }) => {
  await deleteAssessment(getDb(), user.id, params.id);
});

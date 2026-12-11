import { createAssessmentInput, listAssessmentsQuery } from "@/contracts/assessments";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { createAssessment, listAssessments } from "@/server/modules/assessments/service";

export const GET = authedRoute({ query: listAssessmentsQuery }, async ({ user, query }) =>
  listAssessments(getDb(), user.id, query.examId),
);

/** Manual assessment authored by the learner (no AI). */
export const POST = authedRoute({ body: createAssessmentInput, status: 201 }, async ({ user, body }) =>
  createAssessment(getDb(), user.id, body),
);

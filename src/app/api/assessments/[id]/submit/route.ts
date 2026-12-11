import { submitAssessmentInput } from "@/contracts/assessments";
import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { submitAssessment } from "@/server/modules/assessments/service";

/**
 * Submit answers. MCQs are scored deterministically; descriptive answers are evaluated by AI
 * (`evaluation: "ai"`, consent required) or left for rubric self-evaluation. A stale
 * `expectedSubmissionCount` (double submit) is rejected with DUPLICATE.
 */
export const POST = authedRoute(
  { params: idParams, body: submitAssessmentInput },
  async ({ user, params, body, request, log }) =>
    submitAssessment(getDb(), user.id, params.id, body, { signal: request.signal, log }),
);

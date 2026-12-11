import { generateAssessmentInput } from "@/contracts/assessments";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { generateAssessment } from "@/server/modules/assessments/service";

/**
 * Generate a practice assessment from the syllabus and the learner's material. `deterministic`
 * never calls AI; `ai` requires consent; `auto` falls back to deterministic questions when AI is
 * unavailable. Repeating a request with the same idempotencyKey returns the same assessment.
 */
export const POST = authedRoute({ body: generateAssessmentInput }, async ({ user, body, request, log }) => {
  const r = await generateAssessment(getDb(), user.id, body, { signal: request.signal, log });
  return Response.json({ data: r.assessment }, { status: r.created ? 201 : 200 });
});

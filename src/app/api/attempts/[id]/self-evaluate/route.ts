import { selfEvaluateInput } from "@/contracts/assessments";
import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { selfEvaluate } from "@/server/modules/assessments/service";

/** Rubric self-evaluation of a descriptive answer (the no-AI evaluation path). */
export const POST = authedRoute(
  { params: idParams, body: selfEvaluateInput },
  async ({ user, params, body }) => selfEvaluate(getDb(), user.id, params.id, body),
);

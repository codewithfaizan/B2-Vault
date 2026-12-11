import { z } from "zod";
import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { explainPlanVersion } from "@/server/modules/planning/explain";

/** User-initiated AI explanation (advisory text only; the plan itself never changes). */
export const POST = authedRoute(
  { params: idParams, body: z.object({ regenerate: z.boolean().optional() }) },
  async ({ user, params, body, request, log }) =>
    explainPlanVersion(getDb(), user.id, params.id, {
      regenerate: body.regenerate,
      signal: request.signal,
      log,
    }),
);

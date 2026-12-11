import { idParams } from "@/contracts/common";
import { generatePlanInput } from "@/contracts/planning";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { generatePlanVersion } from "@/server/modules/planning/service";

/** Generate a plan version from the current syllabus, availability and progress (deterministic). */
export const POST = authedRoute(
  { params: idParams, body: generatePlanInput },
  async ({ user, params, body }) => {
    const r = await generatePlanVersion(getDb(), user.id, params.id, { activate: body.activate });
    return Response.json({ data: r }, { status: r.created ? 201 : 200 });
  },
);

import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { adaptPlan } from "@/server/modules/planning/service";

/** Re-plan from today using mastery, completed work and weak topics; the new version becomes active. */
export const POST = authedRoute({ params: idParams }, async ({ user, params }) => {
  const r = await adaptPlan(getDb(), user.id, params.id);
  return Response.json({ data: r }, { status: r.created ? 201 : 200 });
});

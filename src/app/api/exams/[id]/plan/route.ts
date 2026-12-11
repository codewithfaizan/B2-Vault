import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { getPlan } from "@/server/modules/planning/service";

/** The exam's plan: active version (with tasks) and the version history. */
export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  getPlan(getDb(), user.id, params.id),
);

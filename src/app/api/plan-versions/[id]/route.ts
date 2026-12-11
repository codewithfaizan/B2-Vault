import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { getPlanVersion } from "@/server/modules/planning/service";

export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  getPlanVersion(getDb(), user.id, params.id),
);

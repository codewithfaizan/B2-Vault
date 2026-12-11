import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { activateVersion } from "@/server/modules/planning/service";

export const POST = authedRoute({ params: idParams }, async ({ user, params }) =>
  activateVersion(getDb(), user.id, params.id),
);

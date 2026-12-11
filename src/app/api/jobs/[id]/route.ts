import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { getJob } from "@/server/modules/jobs/service";

export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  getJob(getDb(), user.id, params.id),
);

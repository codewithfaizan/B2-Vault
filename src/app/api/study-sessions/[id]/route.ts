import { idParams } from "@/contracts/common";
import { finishSessionInput } from "@/contracts/study";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { finishSession } from "@/server/modules/study/service";

export const PATCH = authedRoute(
  { params: idParams, body: finishSessionInput },
  async ({ user, params, body }) => finishSession(getDb(), user.id, params.id, body),
);

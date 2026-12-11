import { idParams } from "@/contracts/common";
import { setPrerequisitesInput } from "@/contracts/syllabus";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { setPrerequisites } from "@/server/modules/syllabus/service";

export const PUT = authedRoute(
  { params: idParams, body: setPrerequisitesInput },
  async ({ user, params, body }) => setPrerequisites(getDb(), user.id, params.id, body.prerequisiteIds),
);

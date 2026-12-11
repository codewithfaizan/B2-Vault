import { idParams } from "@/contracts/common";
import { updateTopicInput } from "@/contracts/syllabus";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { deleteTopic, updateTopic } from "@/server/modules/syllabus/service";

export const PATCH = authedRoute(
  { params: idParams, body: updateTopicInput },
  async ({ user, params, body }) => updateTopic(getDb(), user.id, params.id, body),
);

export const DELETE = authedRoute({ params: idParams }, async ({ user, params }) => {
  await deleteTopic(getDb(), user.id, params.id);
  return undefined;
});

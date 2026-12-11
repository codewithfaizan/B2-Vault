import { idParams } from "@/contracts/common";
import { createTopicInput } from "@/contracts/syllabus";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { createTopic } from "@/server/modules/syllabus/service";

export const POST = authedRoute(
  { params: idParams, body: createTopicInput, status: 201 },
  async ({ user, params, body }) => createTopic(getDb(), user.id, params.id, body),
);

import { updateThreadInput } from "@/contracts/chat";
import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { deleteThread, getThread, renameThread } from "@/server/modules/chat/service";

export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  getThread(getDb(), user.id, params.id),
);

export const PATCH = authedRoute(
  { params: idParams, body: updateThreadInput },
  async ({ user, params, body }) => renameThread(getDb(), user.id, params.id, body.title),
);

export const DELETE = authedRoute({ params: idParams }, async ({ user, params }) => {
  await deleteThread(getDb(), user.id, params.id);
});

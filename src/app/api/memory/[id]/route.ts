import { idParams } from "@/contracts/common";
import { updateMemoryInput } from "@/contracts/notes";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { deleteMemory, updateMemory } from "@/server/modules/memory/service";

export const PATCH = authedRoute(
  { params: idParams, body: updateMemoryInput },
  async ({ user, params, body }) => updateMemory(getDb(), user.id, params.id, body.value),
);

export const DELETE = authedRoute({ params: idParams }, async ({ user, params }) => {
  await deleteMemory(getDb(), user.id, params.id);
});

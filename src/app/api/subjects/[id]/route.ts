import { idParams } from "@/contracts/common";
import { updateSubjectInput } from "@/contracts/syllabus";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { deleteSubject, updateSubject } from "@/server/modules/syllabus/service";

export const PATCH = authedRoute(
  { params: idParams, body: updateSubjectInput },
  async ({ user, params, body }) => updateSubject(getDb(), user.id, params.id, body),
);

export const DELETE = authedRoute({ params: idParams }, async ({ user, params }) => {
  await deleteSubject(getDb(), user.id, params.id);
  return undefined;
});

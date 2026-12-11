import { idParams } from "@/contracts/common";
import { updateNoteInput } from "@/contracts/notes";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { deleteNote, getNote, updateNote } from "@/server/modules/notes/service";

export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  getNote(getDb(), user.id, params.id),
);

/** Optimistic concurrency: send the `version` you edited as `expectedVersion` (409 on mismatch). */
export const PATCH = authedRoute(
  { params: idParams, body: updateNoteInput },
  async ({ user, params, body }) => updateNote(getDb(), user.id, params.id, body),
);

export const DELETE = authedRoute({ params: idParams }, async ({ user, params }) => {
  await deleteNote(getDb(), user.id, params.id);
});

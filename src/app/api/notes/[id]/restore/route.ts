import { idParams } from "@/contracts/common";
import { restoreNoteInput } from "@/contracts/notes";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { restoreNoteVersion } from "@/server/modules/notes/service";

/** Restores an earlier version as a new version; history is never rewritten. */
export const POST = authedRoute(
  { params: idParams, body: restoreNoteInput },
  async ({ user, params, body }) =>
    restoreNoteVersion(getDb(), user.id, params.id, body.version, body.expectedVersion),
);

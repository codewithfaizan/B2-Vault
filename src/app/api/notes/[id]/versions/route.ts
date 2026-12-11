import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { listNoteVersions } from "@/server/modules/notes/service";

export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  listNoteVersions(getDb(), user.id, params.id),
);

import { idParams } from "@/contracts/common";
import { chunksQuery } from "@/contracts/documents";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { listChunks } from "@/server/modules/documents/service";

export const GET = authedRoute({ params: idParams, query: chunksQuery }, async ({ user, params, query }) =>
  listChunks(getDb(), user.id, params.id, query),
);

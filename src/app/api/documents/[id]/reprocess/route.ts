import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { reprocessDocument } from "@/server/modules/documents/service";

export const POST = authedRoute({ params: idParams, status: 202 }, async ({ user, params }) =>
  reprocessDocument(getDb(), user.id, params.id),
);

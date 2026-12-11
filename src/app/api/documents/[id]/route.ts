import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { deleteDocument, getDocument } from "@/server/modules/documents/service";
import { getStorage } from "@/server/storage";

export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  getDocument(getDb(), user.id, params.id),
);

export const DELETE = authedRoute({ params: idParams }, async ({ user, params }) => {
  await deleteDocument(getDb(), getStorage(), user.id, params.id);
  return undefined;
});

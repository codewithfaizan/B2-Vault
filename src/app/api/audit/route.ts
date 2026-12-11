import { listAuditQuery } from "@/contracts/account";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { listAuditEvents } from "@/server/modules/account/service";

/** The signed-in user's own security and activity log (metadata only, never content). */
export const GET = authedRoute({ query: listAuditQuery }, async ({ user, query }) =>
  listAuditEvents(getDb(), user.id, query),
);

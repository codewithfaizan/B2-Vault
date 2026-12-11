import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { requestCancel } from "@/server/jobs/queue";
import { auditSafe } from "@/server/modules/audit/service";
import { getJob } from "@/server/modules/jobs/service";

export const POST = authedRoute({ params: idParams }, async ({ user, params }) => {
  await requestCancel(getDb(), user.id, params.id);
  await auditSafe(getDb(), {
    userId: user.id,
    action: "job.cancel",
    resourceType: "AgentJob",
    resourceId: params.id,
  });
  return getJob(getDb(), user.id, params.id);
});

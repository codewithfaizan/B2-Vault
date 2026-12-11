import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { retryJob } from "@/server/jobs/queue";
import { auditSafe } from "@/server/modules/audit/service";
import { scheduleDrain } from "@/server/jobs/schedule";
import { getJob } from "@/server/modules/jobs/service";

export const POST = authedRoute({ params: idParams, status: 202 }, async ({ user, params }) => {
  await retryJob(getDb(), user.id, params.id);
  await auditSafe(getDb(), {
    userId: user.id,
    action: "job.retry",
    resourceType: "AgentJob",
    resourceId: params.id,
  });
  scheduleDrain({ jobId: params.id });
  return getJob(getDb(), user.id, params.id);
});

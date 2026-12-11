import { authedRoute } from "@/server/http/route";
import { listWorkflows } from "@/server/modules/agent/service";

/** The fixed agent workflows and the typed tools each may use (transparency for the UI). */
export const GET = authedRoute({}, async () => listWorkflows());

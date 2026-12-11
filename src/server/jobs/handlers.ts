/**
 * Job handler registration. Imported by the drain loop and the jobs API so every process
 * (web, worker, serverless drain) knows the same job types.
 */
import { remediationHandler, topicNotesHandler, weeklySummaryHandler } from "@/server/agent/workflows";
import { documentProcessHandler } from "@/server/modules/documents/processor";
import { registerJobHandler } from "./registry";

registerJobHandler(documentProcessHandler);
registerJobHandler(weeklySummaryHandler);
registerJobHandler(remediationHandler);
registerJobHandler(topicNotesHandler);

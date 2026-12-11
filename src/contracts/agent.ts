import { z } from "zod";
import { uuid } from "./common";
import type { JobDto } from "./jobs";

export const startAgentRunInput = z.discriminatedUnion("workflow", [
  z.object({ workflow: z.literal("weekly_summary"), examId: uuid, useAi: z.boolean().default(false) }),
  z.object({
    workflow: z.literal("remediation"),
    examId: uuid,
    maxTopics: z.number().int().min(1).max(5).default(3),
  }),
  z.object({
    workflow: z.literal("topic_notes"),
    examId: uuid,
    topicId: uuid,
    useAi: z.boolean().default(false),
  }),
]);
export type StartAgentRunInput = z.infer<typeof startAgentRunInput>;

export const listAgentRunsQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) });

export interface AgentWorkflowDto {
  name: "weekly_summary" | "remediation" | "topic_notes";
  type: string;
  title: string;
  description: string;
  tools: Array<{ name: string; description: string; permission: "read" | "write" }>;
}

export interface AgentRunDto extends JobDto {
  workflow: AgentWorkflowDto["name"] | null;
}

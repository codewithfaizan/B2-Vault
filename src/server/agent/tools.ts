import "server-only";
import { z } from "zod";
import { HIGHLIGHT_END, HIGHLIGHT_START } from "@/contracts/documents";
import type { Db } from "@/server/db/client";
import { AppError } from "@/server/http/errors";
import type { Logger } from "@/server/observability/logger";
import { getOverview } from "@/server/modules/analytics/service";
import { generateAssessment } from "@/server/modules/assessments/service";
import { auditSafe } from "@/server/modules/audit/service";
import { upsertMemory } from "@/server/modules/memory/service";
import { upsertNoteBySlug } from "@/server/modules/notes/service";
import { adaptPlan, listTasks } from "@/server/modules/planning/service";
import { searchChunks } from "@/server/modules/retrieval/service";

/**
 * The agent's complete capability surface. Agent workflows can only act through these typed tools:
 * every call is input/output validated, permission-checked, time-limited, scoped to the job's user
 * and audited. There is deliberately no tool for SQL, shell, network or filesystem access, and the
 * model never chooses tools — workflows are fixed, bounded step sequences (ADR-0010).
 */
export type ToolPermission = "read" | "write";

export interface ToolContext {
  db: Db;
  userId: string;
  log: Logger;
  signal: AbortSignal;
  /** Permissions granted to the running workflow. */
  permissions: ReadonlySet<ToolPermission>;
  /** For audit correlation. */
  jobId?: string;
}

export interface AgentTool<I, O> {
  name: string;
  description: string;
  permission: ToolPermission;
  timeoutMs: number;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  run(ctx: ToolContext, input: I): Promise<O>;
}

const uuid = z.uuid();

export const searchMaterialTool: AgentTool<
  { query: string; examId?: string; limit: number },
  Array<{ chunkId: string; documentId: string; documentTitle: string; headingPath: string; snippet: string }>
> = {
  name: "search_material",
  description: "Full-text search over the learner's own processed documents.",
  permission: "read",
  timeoutMs: 10_000,
  input: z.object({
    query: z.string().min(1).max(300),
    examId: uuid.optional(),
    limit: z.number().int().min(1).max(20),
  }),
  output: z.array(
    z.object({
      chunkId: z.string(),
      documentId: z.string(),
      documentTitle: z.string(),
      headingPath: z.string(),
      snippet: z.string(),
    }),
  ),
  async run(ctx, input) {
    const hits = await searchChunks(ctx.db, ctx.userId, input.query, { examId: input.examId }, input.limit, {
      match: "any",
    });
    return hits.map((h) => ({
      chunkId: h.chunkId,
      documentId: h.documentId,
      documentTitle: h.documentTitle,
      headingPath: h.headingPath,
      snippet: h.snippet.replaceAll(HIGHLIGHT_START, "").replaceAll(HIGHLIGHT_END, ""),
    }));
  },
};

export const getProgressTool: AgentTool<{ examId: string }, Awaited<ReturnType<typeof getOverview>>> = {
  name: "get_progress",
  description: "Progress overview for an exam: tasks, study minutes, mastery, weak topics, assessment trend.",
  permission: "read",
  timeoutMs: 10_000,
  input: z.object({ examId: uuid }),
  output: z.custom<Awaited<ReturnType<typeof getOverview>>>((v) => typeof v === "object" && v !== null),
  run: (ctx, input) => getOverview(ctx.db, ctx.userId, input.examId),
};

export const getAgendaTool: AgentTool<
  { examId: string; from: string; to: string },
  Array<{ date: string; title: string; kind: string; status: string; minutes: number }>
> = {
  name: "get_agenda",
  description: "Planned study tasks for an exam in a date range.",
  permission: "read",
  timeoutMs: 10_000,
  input: z.object({ examId: uuid, from: z.iso.date(), to: z.iso.date() }),
  output: z.array(
    z.object({
      date: z.string(),
      title: z.string(),
      kind: z.string(),
      status: z.string(),
      minutes: z.number(),
    }),
  ),
  async run(ctx, input) {
    const a = await listTasks(ctx.db, ctx.userId, { examId: input.examId, from: input.from, to: input.to });
    return a.tasks.map((t) => ({
      date: t.scheduledDate,
      title: t.title,
      kind: t.kind,
      status: t.status,
      minutes: t.plannedMinutes,
    }));
  },
};

export const generatePracticeTool: AgentTool<
  { examId: string; topicIds: string[]; questionCount: number; idempotencyKey: string },
  { assessmentId: string; questionCount: number; created: boolean }
> = {
  name: "generate_practice",
  description: "Creates a deterministic practice quiz for the given topics (no AI).",
  permission: "write",
  timeoutMs: 30_000,
  input: z.object({
    examId: uuid,
    topicIds: z.array(uuid).min(1).max(10),
    questionCount: z.number().int().min(1).max(10),
    idempotencyKey: z.string().min(8).max(100),
  }),
  output: z.object({ assessmentId: z.string(), questionCount: z.number(), created: z.boolean() }),
  async run(ctx, input) {
    const r = await generateAssessment(ctx.db, ctx.userId, {
      examId: input.examId,
      topicIds: input.topicIds,
      questionCount: input.questionCount,
      types: ["MCQ", "SHORT"],
      method: "deterministic",
      idempotencyKey: input.idempotencyKey,
    });
    return { assessmentId: r.assessment.id, questionCount: r.assessment.questionCount, created: r.created };
  },
};

export const adaptPlanTool: AgentTool<{ examId: string }, { versionId: string; created: boolean }> = {
  name: "adapt_plan",
  description: "Re-plans the exam deterministically from current progress and activates the new version.",
  permission: "write",
  timeoutMs: 30_000,
  input: z.object({ examId: uuid }),
  output: z.object({ versionId: z.string(), created: z.boolean() }),
  async run(ctx, input) {
    const r = await adaptPlan(ctx.db, ctx.userId, input.examId, "ADAPTED");
    return { versionId: r.version.id, created: r.created };
  },
};

export const saveNoteTool: AgentTool<
  {
    slug: string;
    title: string;
    body: string;
    examId?: string;
    topicId?: string;
    frontmatter: Record<string, string | string[]>;
  },
  { noteId: string; version: number; created: boolean }
> = {
  name: "save_note",
  description: "Creates or updates a generated Markdown note (never overwrites notes the user wrote).",
  permission: "write",
  timeoutMs: 10_000,
  input: z.object({
    slug: z.string().min(1).max(100),
    title: z.string().min(1).max(200),
    body: z.string().max(100_000),
    examId: uuid.optional(),
    topicId: uuid.optional(),
    frontmatter: z.record(z.string(), z.union([z.string().max(1000), z.array(z.string().max(300)).max(50)])),
  }),
  output: z.object({ noteId: z.string(), version: z.number(), created: z.boolean() }),
  async run(ctx, input) {
    const r = await upsertNoteBySlug(
      ctx.db,
      ctx.userId,
      input.slug,
      {
        title: input.title,
        body: input.body,
        examId: input.examId ?? null,
        topicId: input.topicId ?? null,
        frontmatter: input.frontmatter,
        source: "GENERATED",
      },
      "AGENT",
    );
    return { noteId: r.note.id, version: r.note.version, created: r.created };
  },
};

export const rememberTool: AgentTool<{ key: string; value: string }, { memoryId: string }> = {
  name: "remember",
  description: "Records a short, user-visible fact in the agent history memory.",
  permission: "write",
  timeoutMs: 5_000,
  input: z.object({ key: z.string().min(1).max(100), value: z.string().min(1).max(2000) }),
  output: z.object({ memoryId: z.string() }),
  async run(ctx, input) {
    const m = await upsertMemory(
      ctx.db,
      ctx.userId,
      { category: "AGENT_HISTORY", key: input.key, value: input.value },
      "AGENT",
    );
    return { memoryId: m.id };
  },
};

export const AGENT_TOOLS = [
  searchMaterialTool,
  getProgressTool,
  getAgendaTool,
  generatePracticeTool,
  adaptPlanTool,
  saveNoteTool,
  rememberTool,
] as const;

export function describeTools() {
  return AGENT_TOOLS.map((t) => ({ name: t.name, description: t.description, permission: t.permission }));
}

class ToolTimeoutError extends AppError {
  constructor(name: string, ms: number) {
    super("SERVICE_UNAVAILABLE", `Tool ${name} timed out after ${ms} ms`);
  }
}

/**
 * Runs a tool with validation, permission check, timeout and audit. Audit metadata holds only the
 * tool name, outcome and duration — never inputs or outputs (they may contain personal content).
 */
export async function invokeTool<I, O>(
  tool: AgentTool<I, O>,
  rawInput: unknown,
  ctx: ToolContext,
): Promise<O> {
  if (!ctx.permissions.has(tool.permission)) {
    throw new AppError("FORBIDDEN", `This workflow is not allowed to use ${tool.name}`);
  }
  const input = tool.input.parse(rawInput);
  const started = Date.now();
  let outcome = "ok";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (ctx.signal.aborted) throw new AppError("SERVICE_UNAVAILABLE", "Cancelled");
    const result = await Promise.race([
      tool.run(ctx, input),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ToolTimeoutError(tool.name, tool.timeoutMs)), tool.timeoutMs);
      }),
    ]);
    return tool.output.parse(result);
  } catch (e) {
    outcome = e instanceof AppError ? e.code : "error";
    throw e;
  } finally {
    clearTimeout(timer);
    await auditSafe(ctx.db, {
      userId: ctx.userId,
      actorType: "AGENT",
      action: `agent.tool.${tool.name}`,
      resourceType: ctx.jobId ? "AgentJob" : undefined,
      resourceId: ctx.jobId,
      metadata: { outcome, ms: Date.now() - started, permission: tool.permission },
    });
    ctx.log.info("agent.tool", { tool: tool.name, outcome, ms: Date.now() - started });
  }
}

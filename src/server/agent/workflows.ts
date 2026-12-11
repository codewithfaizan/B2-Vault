import "server-only";
import { z } from "zod";
import { runAiTask } from "@/server/ai/gateway";
import { notesTopicTask } from "@/server/ai/tasks/notes-topic";
import { summaryWeeklyTask, type SummaryWeeklyOutput } from "@/server/ai/tasks/summary-weekly";
import { addDays } from "@/server/domain/dates";
import { sentences } from "@/server/domain/question-gen";
import { slugify } from "@/server/domain/text";
import { isAppError } from "@/server/http/errors";
import type { JobHandler, StepContext } from "@/server/jobs/types";
import { JobTerminalError } from "@/server/jobs/types";
import { getChunksByIds } from "@/server/modules/retrieval/service";
import {
  adaptPlanTool,
  generatePracticeTool,
  getAgendaTool,
  getProgressTool,
  invokeTool,
  rememberTool,
  saveNoteTool,
  searchMaterialTool,
  type ToolContext,
  type ToolPermission,
} from "./tools";

/**
 * Agent workflows: fixed, bounded sequences of steps on the persistent job runtime (checkpointed,
 * retryable, cancellable). Each step may call only the tools its workflow declares. AI, when the
 * user opted in for the run, only drafts text; failures fall back to deterministic output.
 */
export const WORKFLOWS = {
  weekly_summary: {
    type: "agent.weekly_summary",
    title: "Weekly summary",
    description: "Summarises the last week and the next one into a note, with next steps.",
    tools: ["get_progress", "get_agenda", "save_note", "remember"],
  },
  remediation: {
    type: "agent.remediation",
    title: "Weak-topic remediation",
    description: "Finds weak topics, creates a practice quiz for them and adapts the plan.",
    tools: ["get_progress", "generate_practice", "adapt_plan", "remember"],
  },
  topic_notes: {
    type: "agent.topic_notes",
    title: "Topic notes",
    description: "Builds revision notes for one topic from your material, with source links.",
    tools: ["search_material", "save_note", "remember"],
  },
} as const;
export type WorkflowName = keyof typeof WORKFLOWS;

/** Maximum tool calls per step (bounds every run). */
const MAX_TOOL_CALLS_PER_STEP = 4;

function toolCtx<I, S extends Record<string, unknown>>(
  ctx: StepContext<I, S>,
  workflow: WorkflowName,
): ToolContext & {
  invoke: <TI, TO>(tool: Parameters<typeof invokeTool<TI, TO>>[0], input: unknown) => Promise<TO>;
} {
  const allowed = new Set<string>(WORKFLOWS[workflow].tools);
  const permissions = new Set<ToolPermission>(["read", "write"]);
  let calls = 0;
  const base: ToolContext = {
    db: ctx.db,
    userId: ctx.job.userId,
    log: ctx.log,
    signal: ctx.signal,
    permissions,
    jobId: ctx.job.id,
  };
  return {
    ...base,
    async invoke(tool, input) {
      if (!allowed.has(tool.name))
        throw new JobTerminalError("TOOL_NOT_ALLOWED", `${workflow} cannot use ${tool.name}`);
      if (++calls > MAX_TOOL_CALLS_PER_STEP)
        throw new JobTerminalError("TOOL_BUDGET_EXCEEDED", "Step tool-call budget exceeded");
      return invokeTool(tool, input, base);
    },
  };
}

/** AI is optional: on any AI failure the workflow continues with deterministic output. */
async function tryAi<T>(fn: () => Promise<T>): Promise<{ value: T | null; fallbackReason: string | null }> {
  try {
    return { value: await fn(), fallbackReason: null };
  } catch (e) {
    if (isAppError(e) && e.code.startsWith("AI_")) return { value: null, fallbackReason: e.code };
    throw e;
  }
}

const pct = (n: number) => Math.round(n * 100);

// ───────────────────────────── weekly summary ─────────────────────────────

const weeklyInput = z.object({ examId: z.uuid(), useAi: z.boolean().default(false) });
type WeeklyState = {
  stats?: {
    today: string;
    examName: string;
    daysRemaining: number;
    studyMinutes7d: number;
    tasksDone: number;
    tasksTotal: number;
    overdue: number;
    masteryPercent: number;
    weakTopics: Array<{ title: string; masteryPercent: number }>;
    subjects: Array<{ name: string; masteryPercent: number }>;
    upcoming: string[];
  };
  noteId?: string;
  aiUsed?: boolean;
  fallbackReason?: string | null;
};

function weeklyMarkdown(s: NonNullable<WeeklyState["stats"]>, ai: SummaryWeeklyOutput | null): string {
  const lines = [
    `# Weekly summary — ${s.examName} (${s.today})`,
    "",
    ai ? `**${ai.headline}**` : `**${s.daysRemaining} days to go · ${s.masteryPercent}% average mastery**`,
    "",
    "## This week",
    `- Study time (last 7 days): ${s.studyMinutes7d} minutes`,
    `- Plan progress: ${s.tasksDone} of ${s.tasksTotal} tasks done${s.overdue ? ` (${s.overdue} overdue)` : ""}`,
    ...(ai?.highlights ?? []).map((h) => `- ${h}`),
    "",
    "## Mastery by subject",
    ...(s.subjects.length
      ? s.subjects.map((x) => `- ${x.name}: ${x.masteryPercent}%`)
      : ["- No syllabus yet"]),
    "",
    "## Weak topics",
    ...(s.weakTopics.length
      ? s.weakTopics.map((t) => `- [[${t.title}]] — ${t.masteryPercent}%`)
      : ["- None detected"]),
    "",
    "## Next 7 days",
    ...(s.upcoming.length ? s.upcoming.map((u) => `- ${u}`) : ["- No planned tasks"]),
    "",
    "## Next steps",
    ...(ai
      ? ai.nextSteps.map((n) => `- ${n}`)
      : [
          ...(s.overdue ? [`- Catch up on ${s.overdue} overdue task(s) or adapt the plan.`] : []),
          ...s.weakTopics.slice(0, 3).map((t) => `- Practise ${t.title} (currently ${t.masteryPercent}%).`),
          ...(s.overdue || s.weakTopics.length ? [] : ["- Keep following your plan."]),
        ]),
  ];
  if (ai) lines.push("", "_Narrative drafted by AI from your statistics; numbers are computed by the app._");
  return lines.join("\n") + "\n";
}

export const weeklySummaryHandler: JobHandler<z.infer<typeof weeklyInput>, WeeklyState> = {
  type: WORKFLOWS.weekly_summary.type,
  input: weeklyInput,
  maxAttempts: 3,
  steps: [
    {
      name: "gather",
      async run(ctx) {
        const t = toolCtx(ctx, "weekly_summary");
        const p = await t.invoke(getProgressTool, { examId: ctx.input.examId });
        if (!p.exam) throw new JobTerminalError("NOT_FOUND", "Exam not found");
        const agenda = await t.invoke(getAgendaTool, {
          examId: ctx.input.examId,
          from: p.today,
          to: addDays(p.today, 6),
        });
        return {
          state: {
            stats: {
              today: p.today,
              examName: p.exam.name,
              daysRemaining: p.exam.daysRemaining,
              studyMinutes7d: p.studyMinutes.last7Days,
              tasksDone: p.tasks.planDone,
              tasksTotal: p.tasks.planTotal,
              overdue: p.tasks.overdue,
              masteryPercent: pct(p.mastery.average),
              weakTopics: p.weakTopics.map((w) => ({ title: w.title, masteryPercent: pct(w.mastery) })),
              subjects: p.mastery.bySubject.map((s) => ({ name: s.name, masteryPercent: pct(s.average) })),
              upcoming: agenda
                .filter((a) => a.status === "PENDING")
                .slice(0, 15)
                .map((a) => `${a.date}: ${a.title} (${a.minutes} min)`),
            },
          },
          output: { weakTopics: p.weakTopics.length, upcoming: agenda.length },
        };
      },
    },
    {
      name: "compose_and_save",
      timeoutMs: 90_000,
      async run(ctx) {
        const s = ctx.state.stats!;
        const ai = ctx.input.useAi
          ? await tryAi(
              async () =>
                (
                  await runAiTask(
                    summaryWeeklyTask,
                    {
                      examName: s.examName,
                      daysRemaining: s.daysRemaining,
                      studyMinutes7d: s.studyMinutes7d,
                      tasksDone: s.tasksDone,
                      tasksTotal: s.tasksTotal,
                      overdue: s.overdue,
                      masteryPercent: s.masteryPercent,
                      weakTopics: s.weakTopics,
                      upcoming: s.upcoming,
                    },
                    { db: ctx.db, userId: ctx.job.userId, signal: ctx.signal, log: ctx.log },
                  )
                ).output,
            )
          : { value: null, fallbackReason: null };
        const t = toolCtx(ctx, "weekly_summary");
        const saved = await t.invoke(saveNoteTool, {
          slug: `weekly-summary-${slugify(s.examName, 40)}-${s.today}`,
          title: `Weekly summary — ${s.examName} — ${s.today}`,
          body: weeklyMarkdown(s, ai.value),
          examId: ctx.input.examId,
          frontmatter: {
            type: "weekly-summary",
            exam: s.examName,
            date: s.today,
            ai: ai.value ? "yes" : "no",
          },
        });
        return {
          state: { noteId: saved.noteId, aiUsed: !!ai.value, fallbackReason: ai.fallbackReason },
          output: { noteId: saved.noteId, aiUsed: !!ai.value, fallbackReason: ai.fallbackReason },
        };
      },
    },
    {
      name: "remember",
      async run(ctx) {
        const s = ctx.state.stats!;
        await toolCtx(ctx, "weekly_summary").invoke(rememberTool, {
          key: `weekly_summary:${s.today}`,
          value: `${s.examName}: ${s.masteryPercent}% mastery, ${s.studyMinutes7d} min studied, ${s.weakTopics.length} weak topic(s), ${s.daysRemaining} days left.`,
        });
      },
    },
  ],
  output: (s) => ({
    noteId: s.noteId ?? null,
    aiUsed: s.aiUsed ?? false,
    fallbackReason: s.fallbackReason ?? null,
  }),
};

// ───────────────────────────── remediation ─────────────────────────────

const remediationInput = z.object({ examId: z.uuid(), maxTopics: z.number().int().min(1).max(5).default(3) });
type RemediationState = {
  topics?: Array<{ id: string; title: string }>;
  assessmentId?: string;
  versionId?: string;
};

export const remediationHandler: JobHandler<z.infer<typeof remediationInput>, RemediationState> = {
  type: WORKFLOWS.remediation.type,
  input: remediationInput,
  maxAttempts: 3,
  steps: [
    {
      name: "find_weak_topics",
      async run(ctx) {
        const p = await toolCtx(ctx, "remediation").invoke(getProgressTool, { examId: ctx.input.examId });
        if (!p.exam) throw new JobTerminalError("NOT_FOUND", "Exam not found");
        const topics = p.weakTopics
          .slice(0, ctx.input.maxTopics)
          .map((w) => ({ id: w.topicId, title: w.title }));
        return { state: { topics }, output: { weakTopics: topics.length } };
      },
    },
    {
      name: "create_practice",
      async run(ctx) {
        const topics = ctx.state.topics ?? [];
        if (!topics.length) return { output: { skipped: true } };
        const r = await toolCtx(ctx, "remediation").invoke(generatePracticeTool, {
          examId: ctx.input.examId,
          topicIds: topics.map((t) => t.id),
          questionCount: Math.min(10, topics.length * 2),
          idempotencyKey: `agent:${ctx.job.id}:practice`,
        });
        return { state: { assessmentId: r.assessmentId }, output: { assessmentId: r.assessmentId } };
      },
    },
    {
      name: "adapt_plan",
      async run(ctx) {
        if (!ctx.state.topics?.length) return { output: { skipped: true } };
        const hasPlan = await ctx.db.studyPlan.count({
          where: { examId: ctx.input.examId, userId: ctx.job.userId, activeVersionId: { not: null } },
        });
        if (!hasPlan) return { output: { skipped: true, reason: "no_active_plan" } };
        const r = await toolCtx(ctx, "remediation").invoke(adaptPlanTool, { examId: ctx.input.examId });
        return { state: { versionId: r.versionId }, output: { versionId: r.versionId } };
      },
    },
    {
      name: "remember",
      async run(ctx) {
        const topics = ctx.state.topics ?? [];
        if (!topics.length) return;
        const today = new Date().toISOString().slice(0, 10);
        await toolCtx(ctx, "remediation").invoke(rememberTool, {
          key: `remediation:${today}`,
          value: `Remediation for ${topics.map((t) => t.title).join(", ")}: practice quiz created${ctx.state.versionId ? " and plan adapted" : ""}.`,
        });
      },
    },
  ],
  output: (s) => ({
    weakTopics: (s.topics ?? []).map((t) => t.title),
    assessmentId: s.assessmentId ?? null,
    planVersionId: s.versionId ?? null,
  }),
};

// ───────────────────────────── topic notes ─────────────────────────────

const topicNotesInput = z.object({ examId: z.uuid(), topicId: z.uuid(), useAi: z.boolean().default(false) });
type TopicNotesState = {
  topicTitle?: string;
  chunkIds?: string[];
  noteId?: string;
  aiUsed?: boolean;
  fallbackReason?: string | null;
};

export const topicNotesHandler: JobHandler<z.infer<typeof topicNotesInput>, TopicNotesState> = {
  type: WORKFLOWS.topic_notes.type,
  input: topicNotesInput,
  maxAttempts: 3,
  steps: [
    {
      name: "retrieve",
      async run(ctx) {
        const topic = await ctx.db.syllabusTopic.findFirst({
          where: { id: ctx.input.topicId, examId: ctx.input.examId, userId: ctx.job.userId },
          include: { children: { select: { title: true } } },
        });
        if (!topic) throw new JobTerminalError("NOT_FOUND", "Topic not found");
        const query = [topic.title, ...topic.children.map((c) => c.title)].join(" ").slice(0, 300);
        const t = toolCtx(ctx, "topic_notes");
        let hits = await t.invoke(searchMaterialTool, { query, examId: ctx.input.examId, limit: 6 });
        if (!hits.length) hits = await t.invoke(searchMaterialTool, { query, limit: 6 });
        return {
          state: { topicTitle: topic.title, chunkIds: hits.map((h) => h.chunkId) },
          output: { sources: hits.length },
        };
      },
    },
    {
      name: "compose_and_save",
      timeoutMs: 90_000,
      async run(ctx) {
        const title = ctx.state.topicTitle!;
        const chunks = await getChunksByIds(ctx.db, ctx.job.userId, ctx.state.chunkIds ?? []);
        const refs = chunks.map((c, i) => ({ ref: `S${i + 1}`, chunk: c }));
        const cite = (ref: string) => {
          const c = refs.find((r) => r.ref === ref)?.chunk;
          if (!c) return "";
          const loc = [c.headingPath, c.pageStart !== null ? `p. ${c.pageStart}` : ""]
            .filter(Boolean)
            .join(", ");
          return `[${ref}](paw://documents/${c.documentId}#chunk-${c.id} "${c.documentTitle}${loc ? ` — ${loc}` : ""}")`;
        };
        const ai =
          ctx.input.useAi && refs.length
            ? await tryAi(
                async () =>
                  (
                    await runAiTask(
                      notesTopicTask,
                      {
                        topic: title,
                        sources: refs.map((r) => ({
                          ref: r.ref,
                          title: r.chunk.documentTitle,
                          text: r.chunk.text.slice(0, 2500),
                        })),
                      },
                      { db: ctx.db, userId: ctx.job.userId, signal: ctx.signal, log: ctx.log },
                    )
                  ).output,
              )
            : { value: null, fallbackReason: null };

        const body: string[] = [`# ${title}`, ""];
        if (!refs.length) {
          body.push(
            "No material about this topic was found in your documents yet. Upload notes or a textbook chapter, then run this again.",
          );
        } else if (ai.value) {
          body.push(ai.value.summary, "");
          for (const s of ai.value.sections) {
            body.push(
              `## ${s.heading}`,
              ...s.points.map((p) => `- ${p.text} ${p.sources.map(cite).join(" ")}`),
              "",
            );
          }
          body.push("_Drafted by AI from your own material; check the linked sources._");
        } else {
          body.push("Key passages from your material (extracted, not AI-generated).", "");
          for (const r of refs) {
            const key = sentences(r.chunk.text).slice(0, 3);
            body.push(
              `## ${r.chunk.headingPath || r.chunk.documentTitle}`,
              ...(key.length ? key : [r.chunk.text.slice(0, 400)]).map((k) => `- ${k} ${cite(r.ref)}`),
              "",
            );
          }
        }
        body.push(
          "",
          "## Sources",
          ...refs.map(
            (r) =>
              `- ${r.ref}: ${r.chunk.documentTitle}${r.chunk.headingPath ? ` — ${r.chunk.headingPath}` : ""}${r.chunk.pageStart !== null ? `, p. ${r.chunk.pageStart}` : ""}`,
          ),
        );

        const saved = await toolCtx(ctx, "topic_notes").invoke(saveNoteTool, {
          slug: `topic-notes-${slugify(title, 60)}`,
          title: `${title} — notes`,
          body: body.join("\n") + "\n",
          examId: ctx.input.examId,
          topicId: ctx.input.topicId,
          frontmatter: {
            type: "topic-notes",
            topic: title,
            sources: [...new Set(refs.map((r) => r.chunk.documentTitle))],
            ai: ai.value ? "yes" : "no",
          },
        });
        return {
          state: { noteId: saved.noteId, aiUsed: !!ai.value, fallbackReason: ai.fallbackReason },
          output: { noteId: saved.noteId, aiUsed: !!ai.value, fallbackReason: ai.fallbackReason },
        };
      },
    },
    {
      name: "remember",
      async run(ctx) {
        await toolCtx(ctx, "topic_notes").invoke(rememberTool, {
          key: `topic_notes:${ctx.input.topicId}`,
          value: `Notes for ${ctx.state.topicTitle} built from ${ctx.state.chunkIds?.length ?? 0} source passage(s).`,
        });
      },
    },
  ],
  output: (s) => ({
    noteId: s.noteId ?? null,
    aiUsed: s.aiUsed ?? false,
    fallbackReason: s.fallbackReason ?? null,
  }),
};

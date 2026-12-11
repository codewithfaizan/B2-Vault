import "server-only";
import type {
  AssessmentDto,
  AssessmentSummaryDto,
  AttemptDto,
  CreateAssessmentInput,
  GenerateAssessmentInput,
  MasteryChangeDto,
  QuestionDto,
  SelfEvaluateInput,
  SubmissionResultDto,
  SubmitAssessmentInput,
} from "@/contracts/assessments";
import type { Assessment, Attempt, Prisma, Question } from "@/generated/prisma/client";
import { requireAiEnabled, runAiTask } from "@/server/ai/gateway";
import { answerEvaluateTask } from "@/server/ai/tasks/answer-evaluate";
import { assessmentGenerateTask } from "@/server/ai/tasks/assessment-generate";
import { getEnv } from "@/server/config/env";
import type { Db, DbOrTx } from "@/server/db/client";
import { isUniqueViolation } from "@/server/db/errors";
import {
  applyRubric,
  isRegression,
  scoreMcq,
  topicRatios,
  updateMastery,
  WEAK_THRESHOLD,
  type RubricCriterion,
} from "@/server/domain/mastery";
import {
  generateQuestions,
  type GeneratedQuestion,
  type GenSource,
  type GenTopic,
} from "@/server/domain/question-gen";
import { enforceRateLimit } from "@/server/http/rate-limit";
import { AppError, isAppError, notFound } from "@/server/http/errors";
import type { Logger } from "@/server/observability/logger";
import { audit } from "@/server/modules/audit/service";
import { requireExam } from "@/server/modules/exams/service";
import { adaptPlan } from "@/server/modules/planning/service";
import { getChunksByIds, retrieveContext } from "@/server/modules/retrieval/service";

const DETERMINISTIC_EVALUATOR = "deterministic-v1";
const SELF_EVALUATOR = "self-v1";

type QuestionRow = Question & { topic: { title: string } | null; attempts: Attempt[] };
type AssessmentRow = Assessment & { questions: QuestionRow[] };

const rubricOf = (q: Question) => (q.rubric as unknown as RubricCriterion[]) ?? [];

async function load(db: DbOrTx, userId: string, id: string): Promise<AssessmentRow> {
  const a = await db.assessment.findFirst({
    where: { id, userId },
    include: {
      questions: {
        orderBy: { position: "asc" },
        include: {
          topic: { select: { title: true } },
          attempts: { orderBy: { attemptNumber: "desc" }, take: 1 },
        },
      },
    },
  });
  if (!a) throw notFound("Assessment");
  return a;
}

function toAttemptDto(t: Attempt): AttemptDto {
  return {
    id: t.id,
    questionId: t.questionId,
    attemptNumber: t.attemptNumber,
    response: t.response,
    selectedOptionIndex: t.selectedOptionIndex,
    status: t.status,
    evaluationMethod: t.evaluationMethod,
    score: t.score,
    maxScore: t.maxScore,
    feedback: t.feedback,
    criteriaScores: (t.criteriaScores as unknown as AttemptDto["criteriaScores"]) ?? [],
  };
}

function toSummary(a: Assessment, questionCount: number): AssessmentSummaryDto {
  return {
    id: a.id,
    examId: a.examId,
    title: a.title,
    origin: a.origin,
    status: a.status,
    questionCount,
    submissionCount: a.submissionCount,
    lastScore: a.lastScore,
    lastMaxScore: a.lastMaxScore,
    createdAt: a.createdAt.toISOString(),
    submittedAt: a.submittedAt?.toISOString() ?? null,
  };
}

async function toDto(
  db: DbOrTx,
  userId: string,
  a: AssessmentRow,
  fallbackReason?: string | null,
): Promise<AssessmentDto> {
  const revealed = a.submissionCount > 0;
  const chunkIds = [...new Set(a.questions.flatMap((q) => q.sourceChunkIds))];
  const chunks = new Map((await getChunksByIds(db, userId, chunkIds)).map((c) => [c.id, c]));
  const questions: QuestionDto[] = a.questions.map((q) => ({
    id: q.id,
    topicId: q.topicId,
    topicTitle: q.topic?.title ?? null,
    type: q.type,
    prompt: q.prompt,
    options: q.options,
    maxPoints: q.maxPoints,
    position: q.position,
    rubric: rubricOf(q),
    correctOptionIndex: revealed ? q.correctOptionIndex : null,
    modelAnswer: revealed ? q.modelAnswer : null,
    sources: q.sourceChunkIds
      .map((id) => chunks.get(id))
      .filter((c): c is NonNullable<typeof c> => !!c)
      .map((c) => ({
        chunkId: c.id,
        documentId: c.documentId,
        documentTitle: c.documentTitle,
        pageStart: c.pageStart,
        headingPath: c.headingPath,
      })),
    latestAttempt:
      q.attempts[0] && q.attempts[0].attemptNumber === a.submissionCount ? toAttemptDto(q.attempts[0]) : null,
  }));
  return {
    ...toSummary(a, a.questions.length),
    questions,
    ...(fallbackReason !== undefined ? { fallbackReason } : {}),
  };
}

export async function getAssessment(db: DbOrTx, userId: string, id: string): Promise<AssessmentDto> {
  return toDto(db, userId, await load(db, userId, id));
}

export async function listAssessments(
  db: DbOrTx,
  userId: string,
  examId?: string,
): Promise<AssessmentSummaryDto[]> {
  const rows = await db.assessment.findMany({
    where: { userId, ...(examId ? { examId } : {}) },
    include: { _count: { select: { questions: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows.map((a) => toSummary(a, a._count.questions));
}

export async function deleteAssessment(db: Db, userId: string, id: string): Promise<void> {
  const { count } = await db.assessment.deleteMany({ where: { id, userId } });
  if (!count) throw notFound("Assessment");
  await audit(db, { userId, action: "assessment.delete", resourceType: "Assessment", resourceId: id });
}

async function assertTopicsInExam(db: DbOrTx, userId: string, examId: string, ids: string[]) {
  if (!ids.length) return;
  const n = await db.syllabusTopic.count({ where: { id: { in: ids }, userId, examId } });
  if (n !== new Set(ids).size) throw new AppError("VALIDATION_ERROR", "Every topic must belong to this exam");
}

async function persist(
  db: Db,
  userId: string,
  data: {
    examId: string;
    title: string;
    origin: Assessment["origin"];
    promptVersion?: string | null;
    aiRequestId?: string | null;
    idempotencyKey?: string | null;
    questions: GeneratedQuestion[] | Array<Omit<GeneratedQuestion, "topicId"> & { topicId: string | null }>;
  },
): Promise<string> {
  return db.$transaction(async (tx) => {
    const a = await tx.assessment.create({
      data: {
        userId,
        examId: data.examId,
        title: data.title.slice(0, 200),
        origin: data.origin,
        promptVersion: data.promptVersion ?? null,
        aiRequestId: data.aiRequestId ?? null,
        idempotencyKey: data.idempotencyKey ?? null,
      },
    });
    await tx.question.createMany({
      data: data.questions.map((q, i) => ({
        assessmentId: a.id,
        userId,
        topicId: q.topicId,
        type: q.type,
        prompt: q.prompt,
        options: q.options,
        correctOptionIndex: q.correctOptionIndex,
        modelAnswer: q.modelAnswer,
        rubric: q.rubric as unknown as Prisma.InputJsonValue,
        maxPoints: q.maxPoints,
        position: i,
        sourceChunkIds: q.sourceChunkIds,
      })),
    });
    await audit(tx, {
      userId,
      action: "assessment.create",
      resourceType: "Assessment",
      resourceId: a.id,
      metadata: { origin: data.origin, questions: data.questions.length },
    });
    return a.id;
  });
}

/** Manual assessment authored by the learner. */
export async function createAssessment(
  db: Db,
  userId: string,
  input: CreateAssessmentInput,
): Promise<AssessmentDto> {
  await requireExam(db, userId, input.examId);
  await enforceRateLimit(db, userId, "assessment.create");
  await assertTopicsInExam(
    db,
    userId,
    input.examId,
    input.questions.map((q) => q.topicId).filter((x): x is string => !!x),
  );
  const id = await persist(db, userId, {
    examId: input.examId,
    title: input.title,
    origin: "MANUAL",
    questions: input.questions.map((q) => ({
      type: q.type,
      topicId: q.topicId ?? null,
      prompt: q.prompt,
      options: q.type === "MCQ" ? q.options : [],
      correctOptionIndex: q.type === "MCQ" ? (q.correctOptionIndex ?? null) : null,
      modelAnswer: q.modelAnswer,
      rubric: q.type === "MCQ" ? [] : q.rubric,
      maxPoints: q.type === "MCQ" ? (q.maxPoints ?? 1) : q.rubric.reduce((s, c) => s + c.points, 0),
      sourceChunkIds: [],
    })),
  });
  return getAssessment(db, userId, id);
}

async function selectTopics(db: DbOrTx, userId: string, examId: string, topicIds?: string[]) {
  const all = await db.syllabusTopic.findMany({
    where: { examId, userId },
    include: { children: { select: { title: true } } },
    orderBy: [{ position: "asc" }, { title: "asc" }],
  });
  const leaves = all.filter((t) => t.children.length === 0 || topicIds?.includes(t.id));
  const toGen = (t: (typeof all)[number]): GenTopic => ({
    id: t.id,
    title: t.title,
    description: t.description,
    objectives: t.learningObjectives,
    childTitles: t.children.map((c) => c.title),
  });
  let chosen = leaves;
  if (topicIds?.length) {
    await assertTopicsInExam(db, userId, examId, topicIds);
    chosen = topicIds.map((id) => all.find((t) => t.id === id)!);
  } else {
    // Weakest topics first (never-assessed topics count as weakest).
    chosen = [...leaves].sort((a, b) => a.mastery - b.mastery || a.position - b.position).slice(0, 10);
  }
  return { chosen: chosen.map(toGen), all: leaves.map(toGen) };
}

async function sourcesFor(
  db: DbOrTx,
  userId: string,
  examId: string,
  topics: GenTopic[],
): Promise<GenSource[]> {
  const out: GenSource[] = [];
  const used = new Set<string>();
  for (const t of topics.slice(0, 10)) {
    let hits = await retrieveContext(db, userId, `${t.title} ${t.childTitles.join(" ")}`, { examId }, 2);
    if (!hits.length) hits = await retrieveContext(db, userId, t.title, {}, 2);
    for (const h of hits) {
      if (used.has(h.id)) continue;
      used.add(h.id);
      out.push({ chunkId: h.id, topicId: t.id, text: h.text.slice(0, 2500) });
    }
  }
  return out;
}

async function generateWithAi(
  db: Db,
  userId: string,
  input: GenerateAssessmentInput,
  topics: GenTopic[],
  sources: GenSource[],
  opts: { signal?: AbortSignal; log?: Logger },
) {
  const tRefs = topics.map((t, i) => ({ ref: `T${i + 1}`, t }));
  const sRefs = sources.slice(0, 30).map((s, i) => ({ ref: `S${i + 1}`, s }));
  const topicRef = new Map(tRefs.map((x) => [x.t.id, x.ref]));
  const r = await runAiTask(
    assessmentGenerateTask,
    {
      count: input.questionCount,
      types: input.types,
      topics: tRefs.map(({ ref, t }) => ({ ref, title: t.title, description: t.description.slice(0, 500) })),
      sources: sRefs.map(({ ref, s }) => ({ ref, topic: topicRef.get(s.topicId)!, text: s.text })),
    },
    { db, userId, ...opts },
  );
  const topicOf = new Map(tRefs.map((x) => [x.ref, x.t.id]));
  const chunkOf = new Map(sRefs.map((x) => [x.ref, x.s.chunkId]));
  const questions: GeneratedQuestion[] = r.output.questions.slice(0, input.questionCount).map((q) => {
    const rubric = q.type === "MCQ" ? [] : q.rubric;
    return {
      type: q.type,
      topicId: topicOf.get(q.topic)!,
      prompt: q.prompt,
      options: q.type === "MCQ" ? q.options : [],
      correctOptionIndex: q.type === "MCQ" ? q.correctOptionIndex : null,
      modelAnswer: q.modelAnswer,
      rubric,
      maxPoints: q.type === "MCQ" ? 1 : rubric.reduce((s, c) => s + c.points, 0),
      sourceChunkIds: q.sources.map((s) => chunkOf.get(s)!).filter(Boolean),
    };
  });
  return { questions, aiRequestId: r.aiRequestId, promptVersion: assessmentGenerateTask.promptVersion };
}

/**
 * Generates a practice assessment. "deterministic" never uses AI; "ai" uses Gemini (errors are
 * surfaced); "auto" uses AI when it is available and otherwise generates deterministic questions,
 * reporting why in `fallbackReason` (no other AI provider is ever tried).
 */
export async function generateAssessment(
  db: Db,
  userId: string,
  input: GenerateAssessmentInput,
  opts: { signal?: AbortSignal; log?: Logger } = {},
): Promise<{ assessment: AssessmentDto; created: boolean }> {
  if (input.idempotencyKey) {
    const existing = await db.assessment.findFirst({
      where: { userId, idempotencyKey: input.idempotencyKey },
    });
    if (existing) return { assessment: await getAssessment(db, userId, existing.id), created: false };
  }
  await enforceRateLimit(db, userId, "assessment.create");
  const exam = await requireExam(db, userId, input.examId);
  const { chosen, all } = await selectTopics(db, userId, exam.id, input.topicIds);
  if (!chosen.length)
    throw new AppError("UNPROCESSABLE", "Add syllabus topics to this exam before generating an assessment");
  const sources = await sourcesFor(db, userId, exam.id, chosen);

  let origin: Assessment["origin"] = "DETERMINISTIC";
  let questions: GeneratedQuestion[] = [];
  let aiRequestId: string | null = null;
  let promptVersion: string | null = null;
  let fallbackReason: string | null = null;

  if (input.method === "ai" || input.method === "auto") {
    try {
      if (input.method === "auto") requireAiEnabled(getEnv());
      const r = await generateWithAi(db, userId, input, chosen, sources, opts);
      questions = r.questions;
      aiRequestId = r.aiRequestId;
      promptVersion = r.promptVersion;
      origin = "AI";
    } catch (e) {
      if (input.method === "ai" || !isAppError(e) || !e.code.startsWith("AI_")) throw e;
      fallbackReason = e.message;
    }
  }
  if (origin === "DETERMINISTIC") {
    questions = generateQuestions({
      topics: chosen,
      allTopics: all,
      sources,
      count: input.questionCount,
      types: input.types,
      seed:
        input.idempotencyKey ??
        `${exam.id}:${chosen.map((t) => t.id).join(",")}:${input.questionCount}:${input.types.join(",")}`,
    });
    promptVersion = "question-gen-v1";
  }
  if (!questions.length)
    throw new AppError("UNPROCESSABLE", "No questions could be generated for these topics");

  const titles = chosen.map((t) => t.title);
  const title = `${origin === "AI" ? "AI quiz" : "Practice quiz"}: ${titles.slice(0, 2).join(", ")}${titles.length > 2 ? ` +${titles.length - 2}` : ""}`;
  try {
    const id = await persist(db, userId, {
      examId: exam.id,
      title,
      origin,
      promptVersion,
      aiRequestId,
      idempotencyKey: input.idempotencyKey ?? null,
      questions,
    });
    return { assessment: { ...(await getAssessment(db, userId, id)), fallbackReason }, created: true };
  } catch (e) {
    if (input.idempotencyKey && isUniqueViolation(e)) {
      const existing = await db.assessment.findFirstOrThrow({
        where: { userId, idempotencyKey: input.idempotencyKey },
      });
      return { assessment: await getAssessment(db, userId, existing.id), created: false };
    }
    throw e;
  }
}

/**
 * Applies mastery updates for topics whose answers in this attempt are all evaluated. Each
 * (assessment, attempt, topic) is applied once (ProgressRecord.referenceId guards re-application).
 */
async function applyMastery(
  tx: DbOrTx,
  userId: string,
  a: Assessment,
  attemptNumber: number,
): Promise<MasteryChangeDto[]> {
  const attempts = await tx.attempt.findMany({
    where: { assessmentId: a.id, attemptNumber },
    include: { question: { select: { topicId: true } } },
  });
  const referenceId = `${a.id}#${attemptNumber}`;
  const byTopic = new Map<string, typeof attempts>();
  for (const t of attempts) {
    const topicId = t.question.topicId;
    if (topicId) byTopic.set(topicId, [...(byTopic.get(topicId) ?? []), t]);
  }
  const ready = [...byTopic].filter(([, ts]) => ts.every((t) => t.status === "EVALUATED")).map(([id]) => id);
  if (!ready.length) return [];
  const done = new Set(
    (
      await tx.progressRecord.findMany({
        where: { userId, referenceId, topicId: { in: ready } },
        select: { topicId: true },
      })
    ).map((r) => r.topicId),
  );
  const ratios = topicRatios(
    attempts
      .filter((t) => t.question.topicId && ready.includes(t.question.topicId))
      .map((t) => ({ topicId: t.question.topicId, score: t.score, maxScore: t.maxScore })),
  );
  const changes: MasteryChangeDto[] = [];
  for (const topicId of ready.sort()) {
    if (done.has(topicId)) continue;
    const ratio = ratios.get(topicId);
    if (ratio === undefined) continue;
    const topic = await tx.syllabusTopic.findUniqueOrThrow({ where: { id: topicId } });
    const after = updateMastery(topic.mastery, ratio);
    await tx.syllabusTopic.update({
      where: { id: topicId },
      data: { mastery: after, masteryUpdatedAt: new Date() },
    });
    await tx.progressRecord.create({
      data: {
        userId,
        examId: a.examId,
        topicId,
        source: "ASSESSMENT",
        masteryBefore: topic.mastery,
        masteryAfter: after,
        scoreRatio: ratio,
        referenceId,
      },
    });
    changes.push({
      topicId,
      topicTitle: topic.title,
      before: topic.mastery,
      after,
      scoreRatio: ratio,
      regression: isRegression(topic.mastery, after),
    });
  }
  return changes;
}

/** Recomputes the assessment's status and score after evaluations change. */
async function finalize(tx: DbOrTx, a: Assessment, attemptNumber: number): Promise<number> {
  const attempts = await tx.attempt.findMany({ where: { assessmentId: a.id, attemptNumber } });
  const pending = attempts.filter((t) => t.status !== "EVALUATED").length;
  await tx.assessment.update({
    where: { id: a.id },
    data:
      pending === 0
        ? {
            status: "EVALUATED",
            lastScore: attempts.reduce((s, t) => s + (t.score ?? 0), 0),
            lastMaxScore: attempts.reduce((s, t) => s + t.maxScore, 0),
          }
        : { status: "SUBMITTED" },
  });
  return pending;
}

/**
 * Adaptive learning: after an evaluation that reveals weak or regressed topics, re-plan the exam
 * (deterministic, no AI). Only when a plan is already active; earlier versions stay available.
 */
async function adaptAfterEvaluation(
  db: Db,
  userId: string,
  examId: string,
  changes: MasteryChangeDto[],
  log?: Logger,
): Promise<{ recommendAdaptPlan: boolean; adaptedPlanVersionId: string | null }> {
  const recommendAdaptPlan = changes.some((c) => c.regression || c.after < WEAK_THRESHOLD);
  if (!recommendAdaptPlan) return { recommendAdaptPlan, adaptedPlanVersionId: null };
  const plan = await db.studyPlan.findFirst({ where: { examId, userId, activeVersionId: { not: null } } });
  if (!plan) return { recommendAdaptPlan, adaptedPlanVersionId: null };
  try {
    const r = await adaptPlan(db, userId, examId, "ADAPTED");
    return { recommendAdaptPlan, adaptedPlanVersionId: r.version.id };
  } catch (e) {
    // The evaluation itself succeeded; re-planning can be retried from the plan screen.
    log?.warn("assessment.adapt_failed", { error: e instanceof Error ? e.message : String(e) });
    return { recommendAdaptPlan, adaptedPlanVersionId: null };
  }
}

export async function submitAssessment(
  db: Db,
  userId: string,
  id: string,
  input: SubmitAssessmentInput,
  opts: { signal?: AbortSignal; log?: Logger } = {},
): Promise<SubmissionResultDto> {
  const a = await load(db, userId, id);
  if (a.submissionCount !== input.expectedSubmissionCount) {
    throw new AppError("DUPLICATE", "This assessment has already been submitted. Reload to see the result.", {
      submissionCount: a.submissionCount,
    });
  }
  const byQuestion = new Map(input.answers.map((x) => [x.questionId, x]));
  for (const qid of byQuestion.keys()) {
    if (!a.questions.some((q) => q.id === qid))
      throw new AppError("VALIDATION_ERROR", "An answer refers to a question not in this assessment");
  }
  const attemptNumber = a.submissionCount + 1;

  type Draft = Omit<Prisma.AttemptCreateManyInput, "assessmentId" | "userId" | "attemptNumber">;
  const drafts = new Map<string, Draft>();
  const toEvaluate: QuestionRow[] = [];
  for (const q of a.questions) {
    const ans = byQuestion.get(q.id);
    const response = ans?.response?.trim() ?? "";
    const selected = ans?.selectedOptionIndex ?? null;
    const base = {
      questionId: q.id,
      response,
      selectedOptionIndex: selected,
      maxScore: q.maxPoints,
      rubricVersion: q.rubricVersion,
    };
    if (q.type === "MCQ") {
      const score = scoreMcq(selected, q.correctOptionIndex ?? -1, q.maxPoints);
      drafts.set(q.id, {
        ...base,
        status: "EVALUATED",
        evaluationMethod: "DETERMINISTIC",
        evaluatorVersion: DETERMINISTIC_EVALUATOR,
        score,
        feedback:
          selected === null
            ? "Not answered."
            : score > 0
              ? "Correct."
              : `Incorrect. The answer was: ${q.options[q.correctOptionIndex ?? 0] ?? ""}`,
        evaluatedAt: new Date(),
      });
    } else if (!response) {
      drafts.set(q.id, {
        ...base,
        status: "EVALUATED",
        evaluationMethod: "DETERMINISTIC",
        evaluatorVersion: DETERMINISTIC_EVALUATOR,
        score: 0,
        feedback: "Not answered.",
        criteriaScores: rubricOf(q).map((c) => ({
          criterionId: c.id,
          points: 0,
          comment: "",
        })) as unknown as Prisma.InputJsonValue,
        evaluatedAt: new Date(),
      });
    } else {
      toEvaluate.push(q);
      drafts.set(q.id, { ...base, status: "NEEDS_SELF_EVALUATION", evaluationMethod: "NONE", score: null });
    }
  }

  // AI rubric evaluation runs before the transaction (no DB locks held during the network call).
  let aiEvaluationError: SubmissionResultDto["aiEvaluationError"] = null;
  if (input.evaluation === "ai" && toEvaluate.length) {
    try {
      for (let i = 0; i < toEvaluate.length; i += 10) {
        const batch = toEvaluate.slice(i, i + 10);
        const r = await runAiTask(
          answerEvaluateTask,
          {
            items: batch.map((q, k) => ({
              ref: `Q${k + 1}`,
              question: q.prompt,
              modelAnswer: q.modelAnswer,
              rubric: rubricOf(q),
              answer: byQuestion.get(q.id)!.response.trim(),
            })),
          },
          { db, userId, ...opts },
        );
        batch.forEach((q, k) => {
          const ev = r.output.evaluations.find((e) => e.question === `Q${k + 1}`)!;
          const applied = applyRubric(rubricOf(q), ev.criteria);
          drafts.set(q.id, {
            ...drafts.get(q.id)!,
            status: "EVALUATED",
            evaluationMethod: "AI",
            evaluatorVersion: answerEvaluateTask.promptVersion,
            score: applied.score,
            maxScore: applied.maxScore || q.maxPoints,
            feedback: ev.feedback,
            criteriaScores: applied.criteria as unknown as Prisma.InputJsonValue,
            aiRequestId: r.aiRequestId,
            evaluatedAt: new Date(),
          });
        });
      }
    } catch (e) {
      if (!isAppError(e) || !e.code.startsWith("AI_")) throw e;
      // Controlled degradation: answers stay pending for self-evaluation.
      aiEvaluationError = { code: e.code, message: e.message };
    }
  }

  const { changes, pending } = await db.$transaction(async (tx) => {
    const { count } = await tx.assessment.updateMany({
      where: { id, userId, submissionCount: input.expectedSubmissionCount },
      data: { submissionCount: { increment: 1 }, submittedAt: new Date(), status: "SUBMITTED" },
    });
    if (count === 0)
      throw new AppError(
        "DUPLICATE",
        "This assessment has already been submitted. Reload to see the result.",
      );
    await tx.attempt.createMany({
      data: [...drafts.values()].map((d) => ({ ...d, assessmentId: id, userId, attemptNumber })),
    });
    const changes = await applyMastery(tx, userId, a, attemptNumber);
    const pending = await finalize(tx, a, attemptNumber);
    await audit(tx, {
      userId,
      action: "assessment.submit",
      resourceType: "Assessment",
      resourceId: id,
      metadata: { attemptNumber, evaluation: input.evaluation, pending },
    });
    return { changes, pending };
  });

  const adapt = await adaptAfterEvaluation(db, userId, a.examId, changes, opts.log);
  return {
    assessment: await getAssessment(db, userId, id),
    masteryChanges: changes,
    pendingSelfEvaluation: pending,
    aiEvaluationError,
    ...adapt,
  };
}

/** The learner scores a descriptive answer against the rubric (the no-AI path). */
export async function selfEvaluate(
  db: Db,
  userId: string,
  attemptId: string,
  input: SelfEvaluateInput,
): Promise<SubmissionResultDto> {
  const attempt = await db.attempt.findFirst({
    where: { id: attemptId, userId },
    include: { question: true, assessment: true },
  });
  if (!attempt) throw notFound("Attempt");
  if (attempt.status === "EVALUATED")
    throw new AppError("INVALID_STATE", "This answer has already been evaluated");
  const applied = applyRubric(rubricOf(attempt.question), input.criteria);
  const { changes, pending } = await db.$transaction(async (tx) => {
    const { count } = await tx.attempt.updateMany({
      where: { id: attemptId, status: { not: "EVALUATED" } },
      data: {
        status: "EVALUATED",
        evaluationMethod: "SELF",
        evaluatorVersion: SELF_EVALUATOR,
        score: applied.score,
        maxScore: applied.maxScore || attempt.maxScore,
        criteriaScores: applied.criteria as unknown as Prisma.InputJsonValue,
        feedback: "Self-assessed against the rubric.",
        evaluatedAt: new Date(),
      },
    });
    if (!count) throw new AppError("INVALID_STATE", "This answer has already been evaluated");
    const changes = await applyMastery(tx, userId, attempt.assessment, attempt.attemptNumber);
    const pending = await finalize(tx, attempt.assessment, attempt.attemptNumber);
    return { changes, pending };
  });
  const adapt = await adaptAfterEvaluation(db, userId, attempt.assessment.examId, changes);
  return {
    assessment: await getAssessment(db, userId, attempt.assessmentId),
    masteryChanges: changes,
    pendingSelfEvaluation: pending,
    aiEvaluationError: null,
    ...adapt,
  };
}

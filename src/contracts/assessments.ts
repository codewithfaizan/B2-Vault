import { z } from "zod";
import { trimmed, uuid } from "./common";

export const questionType = z.enum(["MCQ", "SHORT", "LONG"]);
export type QuestionTypeDto = z.infer<typeof questionType>;

const rubricCriterion = z.object({
  id: z.string().trim().min(1).max(20),
  description: trimmed(1, 300),
  points: z.number().min(0.5).max(20),
});

const manualQuestion = z
  .object({
    type: questionType,
    topicId: uuid.nullable().optional(),
    prompt: trimmed(1, 4000),
    options: z.array(trimmed(1, 500)).max(6).default([]),
    correctOptionIndex: z.number().int().min(0).max(5).nullable().optional(),
    modelAnswer: z.string().trim().max(8000).default(""),
    rubric: z.array(rubricCriterion).max(10).default([]),
    maxPoints: z.number().min(0.5).max(100).optional(),
  })
  .superRefine((q, ctx) => {
    if (q.type === "MCQ") {
      if (q.options.length < 2)
        ctx.addIssue({ code: "custom", path: ["options"], message: "MCQ needs at least 2 options" });
      if (q.correctOptionIndex == null || q.correctOptionIndex >= q.options.length) {
        ctx.addIssue({
          code: "custom",
          path: ["correctOptionIndex"],
          message: "MCQ needs a valid correct option",
        });
      }
    } else if (q.rubric.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["rubric"],
        message: "Descriptive questions need at least one rubric criterion",
      });
    }
    if (new Set(q.rubric.map((c) => c.id)).size !== q.rubric.length) {
      ctx.addIssue({ code: "custom", path: ["rubric"], message: "Rubric criterion ids must be unique" });
    }
  });

export const createAssessmentInput = z.object({
  examId: uuid,
  title: trimmed(1, 200),
  questions: z.array(manualQuestion).min(1).max(50),
});
export type CreateAssessmentInput = z.infer<typeof createAssessmentInput>;

export const generateAssessmentInput = z.object({
  examId: uuid,
  topicIds: z.array(uuid).max(20).optional(),
  questionCount: z.number().int().min(1).max(20).default(5),
  types: z.array(questionType).min(1).max(3).default(["MCQ", "SHORT"]),
  /** deterministic: never uses AI. ai: Gemini (consent required). auto: AI when available, otherwise deterministic. */
  method: z.enum(["deterministic", "ai", "auto"]).default("deterministic"),
  idempotencyKey: z.string().trim().min(8).max(100).optional(),
});
export type GenerateAssessmentInput = z.infer<typeof generateAssessmentInput>;

export const submitAssessmentInput = z.object({
  /** Number of submissions the client has seen; a stale value (e.g. a double click) is rejected. */
  expectedSubmissionCount: z.number().int().min(0),
  answers: z
    .array(
      z.object({
        questionId: uuid,
        selectedOptionIndex: z.number().int().min(0).max(5).nullable().optional(),
        response: z.string().max(10_000).default(""),
      }),
    )
    .max(50),
  /** Descriptive answers: AI rubric evaluation (consent required) or self-evaluation. */
  evaluation: z.enum(["self", "ai"]).default("self"),
});
export type SubmitAssessmentInput = z.infer<typeof submitAssessmentInput>;

export const selfEvaluateInput = z.object({
  criteria: z
    .array(z.object({ criterionId: z.string().max(20), points: z.number().min(0).max(100) }))
    .max(10),
});
export type SelfEvaluateInput = z.infer<typeof selfEvaluateInput>;

export const listAssessmentsQuery = z.object({ examId: uuid.optional() });

export interface RubricCriterionDto {
  id: string;
  description: string;
  points: number;
}

export interface AttemptDto {
  id: string;
  questionId: string;
  attemptNumber: number;
  response: string;
  selectedOptionIndex: number | null;
  status: "EVALUATED" | "NEEDS_SELF_EVALUATION" | "EVALUATION_FAILED";
  evaluationMethod: "DETERMINISTIC" | "AI" | "SELF" | "NONE";
  score: number | null;
  maxScore: number;
  feedback: string;
  criteriaScores: Array<{ criterionId: string; points: number; comment: string }>;
}

export interface QuestionDto {
  id: string;
  topicId: string | null;
  topicTitle: string | null;
  type: QuestionTypeDto;
  prompt: string;
  options: string[];
  maxPoints: number;
  position: number;
  rubric: RubricCriterionDto[];
  /** Revealed only after the first submission. */
  correctOptionIndex: number | null;
  modelAnswer: string | null;
  sources: Array<{
    chunkId: string;
    documentId: string;
    documentTitle: string;
    pageStart: number | null;
    headingPath: string;
  }>;
  latestAttempt: AttemptDto | null;
}

export interface AssessmentSummaryDto {
  id: string;
  examId: string;
  title: string;
  origin: "MANUAL" | "DETERMINISTIC" | "AI";
  status: "READY" | "SUBMITTED" | "EVALUATED";
  questionCount: number;
  submissionCount: number;
  lastScore: number | null;
  lastMaxScore: number | null;
  createdAt: string;
  submittedAt: string | null;
}

export interface AssessmentDto extends AssessmentSummaryDto {
  questions: QuestionDto[];
  /** Set when "auto" generation fell back to deterministic questions. */
  fallbackReason?: string | null;
}

export interface MasteryChangeDto {
  topicId: string;
  topicTitle: string;
  before: number;
  after: number;
  scoreRatio: number;
  regression: boolean;
}

export interface SubmissionResultDto {
  assessment: AssessmentDto;
  masteryChanges: MasteryChangeDto[];
  pendingSelfEvaluation: number;
  /** Set when AI evaluation was requested but could not run (answers fall back to self-evaluation). */
  aiEvaluationError: { code: string; message: string } | null;
  recommendAdaptPlan: boolean;
  /** When weak or regressed topics were found and the exam has an active plan, an adapted plan version is generated and activated. */
  adaptedPlanVersionId: string | null;
}

export interface AnalyticsOverviewDto {
  today: string;
  exam: { id: string; name: string; targetDate: string; daysRemaining: number } | null;
  tasks: {
    today: number;
    todayDone: number;
    overdue: number;
    planTotal: number;
    planDone: number;
    completionPct: number;
  };
  studyMinutes: { last7Days: number; byDay: Array<{ date: string; minutes: number }> };
  mastery: {
    average: number;
    bySubject: Array<{ subjectId: string; name: string; average: number; topics: number }>;
  };
  weakTopics: Array<{ topicId: string; title: string; mastery: number }>;
  assessmentTrend: Array<{ assessmentId: string; title: string; submittedAt: string; ratio: number }>;
}

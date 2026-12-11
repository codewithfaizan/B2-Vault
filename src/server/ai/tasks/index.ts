import type { AiTask } from "../types";
import { answerEvaluateTask } from "./answer-evaluate";
import { assessmentGenerateTask } from "./assessment-generate";
import { notesTopicTask } from "./notes-topic";
import { summaryWeeklyTask } from "./summary-weekly";
import { connectivityCheckTask } from "./connectivity-check";
import { groundedAnswerTask } from "./grounded-answer";
import { planExplainTask } from "./plan-explain";
import { syllabusExtractTask } from "./syllabus-extract";

/** Every AI operation the app can perform. Each has a versioned prompt, schemas and a mock. */
export const AI_TASKS: ReadonlyArray<AiTask<never, unknown>> = [
  connectivityCheckTask as AiTask<never, unknown>,
  groundedAnswerTask as AiTask<never, unknown>,
  planExplainTask as AiTask<never, unknown>,
  syllabusExtractTask as AiTask<never, unknown>,
  assessmentGenerateTask as AiTask<never, unknown>,
  answerEvaluateTask as AiTask<never, unknown>,
  summaryWeeklyTask as AiTask<never, unknown>,
  notesTopicTask as AiTask<never, unknown>,
];

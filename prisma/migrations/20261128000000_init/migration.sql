-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ExamStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "TopicSource" AS ENUM ('MANUAL', 'EXTRACTED', 'AI_SUGGESTED');

-- CreateEnum
CREATE TYPE "DocumentKind" AS ENUM ('SYLLABUS', 'TEXTBOOK', 'PAST_PAPER', 'NOTES', 'OTHER');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('QUEUED', 'PROCESSING', 'READY', 'FAILED', 'NEEDS_OCR', 'ENCRYPTED', 'UNSUPPORTED');

-- CreateEnum
CREATE TYPE "PlanVersionReason" AS ENUM ('INITIAL', 'REGENERATED', 'ADAPTED', 'DATE_CHANGED');

-- CreateEnum
CREATE TYPE "Feasibility" AS ENUM ('FEASIBLE', 'TIGHT', 'INFEASIBLE');

-- CreateEnum
CREATE TYPE "TaskKind" AS ENUM ('LEARN', 'PRACTICE', 'REVISE', 'MOCK_EXAM');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('PENDING', 'DONE', 'SKIPPED');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "AssessmentOrigin" AS ENUM ('MANUAL', 'DETERMINISTIC', 'AI');

-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('READY', 'SUBMITTED', 'EVALUATED');

-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('MCQ', 'SHORT', 'LONG');

-- CreateEnum
CREATE TYPE "EvaluationMethod" AS ENUM ('DETERMINISTIC', 'AI', 'SELF', 'NONE');

-- CreateEnum
CREATE TYPE "AttemptStatus" AS ENUM ('EVALUATED', 'NEEDS_SELF_EVALUATION', 'EVALUATION_FAILED');

-- CreateEnum
CREATE TYPE "ProgressSource" AS ENUM ('ASSESSMENT', 'STUDY_SESSION', 'MANUAL');

-- CreateEnum
CREATE TYPE "AIRequestStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'REJECTED');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StepStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "ActorType" AS ENUM ('USER', 'SYSTEM', 'AGENT');

-- CreateEnum
CREATE TYPE "NoteSource" AS ENUM ('MANUAL', 'GENERATED', 'IMPORTED');

-- CreateEnum
CREATE TYPE "MemoryCategory" AS ENUM ('USER_PREFERENCE', 'LEARNING_PROFILE', 'LEARNING_HISTORY', 'PROJECT_CONTEXT', 'AGENT_HISTORY');

-- CreateEnum
CREATE TYPE "ChatRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('COMPLETE', 'INTERRUPTED', 'FAILED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "aiConsentAt" TIMESTAMPTZ(3),
    "aiConsentVersion" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LearnerProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "weekdayMinutes" INTEGER[] DEFAULT ARRAY[60, 90, 90, 90, 90, 90, 60]::INTEGER[],
    "preferredSessionMinutes" INTEGER NOT NULL DEFAULT 45,
    "goals" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "LearnerProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Exam" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "targetDate" DATE NOT NULL,
    "status" "ExamStatus" NOT NULL DEFAULT 'ACTIVE',
    "weekdayMinutes" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Exam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subject" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "officialWeight" DOUBLE PRECISION,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Subject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyllabusTopic" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "parentId" TEXT,
    "parentKey" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "normalizedTitle" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "learningObjectives" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "officialWeight" DOUBLE PRECISION,
    "estimatedMinutes" INTEGER NOT NULL DEFAULT 60,
    "difficulty" INTEGER NOT NULL DEFAULT 3,
    "position" INTEGER NOT NULL DEFAULT 0,
    "source" "TopicSource" NOT NULL DEFAULT 'MANUAL',
    "mastery" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "masteryUpdatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SyllabusTopic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TopicPrerequisite" (
    "topicId" TEXT NOT NULL,
    "prerequisiteId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TopicPrerequisite_pkey" PRIMARY KEY ("topicId","prerequisiteId")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT,
    "kind" "DocumentKind" NOT NULL DEFAULT 'OTHER',
    "title" TEXT NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "contentHash" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'QUEUED',
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "pageCount" INTEGER,
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "charCount" INTEGER NOT NULL DEFAULT 0,
    "parserVersion" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "processedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentChunk" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "pageStart" INTEGER,
    "pageEnd" INTEGER,
    "headingPath" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL,
    "charCount" INTEGER NOT NULL,
    "contentHash" TEXT NOT NULL,
    "search" tsvector,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyPlan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "activeVersionId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StudyPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyPlanVersion" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "reason" "PlanVersionReason" NOT NULL,
    "inputHash" TEXT NOT NULL,
    "plannerVersion" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "targetDate" DATE NOT NULL,
    "feasibility" "Feasibility" NOT NULL,
    "requiredMinutes" INTEGER NOT NULL,
    "availableMinutes" INTEGER NOT NULL,
    "scheduledMinutes" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "unscheduledTopicIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "inputSnapshot" JSONB NOT NULL,
    "aiExplanation" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudyPlanVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyTask" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "topicId" TEXT,
    "scheduledDate" DATE NOT NULL,
    "kind" "TaskKind" NOT NULL,
    "plannedMinutes" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "rationale" TEXT NOT NULL DEFAULT '',
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "completedAt" TIMESTAMPTZ(3),
    "actualMinutes" INTEGER,

    CONSTRAINT "StudyTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudySession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT,
    "topicId" TEXT,
    "taskId" TEXT,
    "status" "SessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMPTZ(3),
    "durationMinutes" INTEGER,
    "focusRating" INTEGER,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StudySession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Assessment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "origin" "AssessmentOrigin" NOT NULL,
    "status" "AssessmentStatus" NOT NULL DEFAULT 'READY',
    "promptVersion" TEXT,
    "aiRequestId" TEXT,
    "idempotencyKey" TEXT,
    "submissionCount" INTEGER NOT NULL DEFAULT 0,
    "lastScore" DOUBLE PRECISION,
    "lastMaxScore" DOUBLE PRECISION,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "submittedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Assessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Question" (
    "id" TEXT NOT NULL,
    "assessmentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "topicId" TEXT,
    "type" "QuestionType" NOT NULL,
    "prompt" TEXT NOT NULL,
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "correctOptionIndex" INTEGER,
    "modelAnswer" TEXT NOT NULL DEFAULT '',
    "rubric" JSONB NOT NULL DEFAULT '[]',
    "rubricVersion" TEXT NOT NULL DEFAULT 'rubric-v1',
    "maxPoints" DOUBLE PRECISION NOT NULL,
    "position" INTEGER NOT NULL,
    "sourceChunkIds" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "Question_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attempt" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "assessmentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "response" TEXT NOT NULL DEFAULT '',
    "selectedOptionIndex" INTEGER,
    "status" "AttemptStatus" NOT NULL,
    "evaluationMethod" "EvaluationMethod" NOT NULL,
    "score" DOUBLE PRECISION,
    "maxScore" DOUBLE PRECISION NOT NULL,
    "feedback" TEXT NOT NULL DEFAULT '',
    "criteriaScores" JSONB NOT NULL DEFAULT '[]',
    "rubricVersion" TEXT NOT NULL,
    "evaluatorVersion" TEXT,
    "sourceContext" JSONB NOT NULL DEFAULT '[]',
    "aiRequestId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evaluatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProgressRecord" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "source" "ProgressSource" NOT NULL,
    "masteryBefore" DOUBLE PRECISION NOT NULL,
    "masteryAfter" DOUBLE PRECISION NOT NULL,
    "scoreRatio" DOUBLE PRECISION,
    "referenceId" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProgressRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "operation" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "status" "AIRequestStatus" NOT NULL DEFAULT 'PENDING',
    "errorCode" TEXT,
    "dedupeKey" TEXT,
    "inputChars" INTEGER NOT NULL DEFAULT 0,
    "latencyMs" INTEGER,
    "result" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AIRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIUsageEvent" (
    "id" TEXT NOT NULL,
    "aiRequestId" TEXT NOT NULL,
    "userId" TEXT,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "thoughtTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AIUsageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'QUEUED',
    "idempotencyKey" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "checkpoint" JSONB NOT NULL DEFAULT '{}',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "runAfter" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedBy" TEXT,
    "lockedUntil" TIMESTAMPTZ(3),
    "cancelRequestedAt" TIMESTAMPTZ(3),
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AgentJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentJobStep" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "status" "StepStatus" NOT NULL,
    "output" JSONB,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AgentJobStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "actorType" "ActorType" NOT NULL,
    "action" TEXT NOT NULL,
    "resourceType" TEXT,
    "resourceId" TEXT,
    "subjectKey" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Note" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT,
    "topicId" TEXT,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "frontmatter" JSONB NOT NULL DEFAULT '{}',
    "source" "NoteSource" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NoteVersion" (
    "id" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "frontmatter" JSONB NOT NULL DEFAULT '{}',
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NoteVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaultFile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "relativePath" TEXT NOT NULL,
    "lastWrittenHash" TEXT NOT NULL,
    "lastWrittenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VaultFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MemoryItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "category" "MemoryCategory" NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "source" "ActorType" NOT NULL DEFAULT 'USER',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MemoryItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatThread" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ChatThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "ChatRole" NOT NULL,
    "content" TEXT NOT NULL,
    "citations" JSONB NOT NULL DEFAULT '[]',
    "status" "MessageStatus" NOT NULL DEFAULT 'COMPLETE',
    "groundedness" JSONB,
    "aiRequestId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "LearnerProfile_userId_key" ON "LearnerProfile"("userId");

-- CreateIndex
CREATE INDEX "Exam_userId_status_idx" ON "Exam"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Exam_userId_name_key" ON "Exam"("userId", "name");

-- CreateIndex
CREATE INDEX "Subject_userId_idx" ON "Subject"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_examId_name_key" ON "Subject"("examId", "name");

-- CreateIndex
CREATE INDEX "SyllabusTopic_examId_idx" ON "SyllabusTopic"("examId");

-- CreateIndex
CREATE INDEX "SyllabusTopic_userId_idx" ON "SyllabusTopic"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "SyllabusTopic_subjectId_parentKey_normalizedTitle_key" ON "SyllabusTopic"("subjectId", "parentKey", "normalizedTitle");

-- CreateIndex
CREATE INDEX "TopicPrerequisite_prerequisiteId_idx" ON "TopicPrerequisite"("prerequisiteId");

-- CreateIndex
CREATE INDEX "TopicPrerequisite_userId_idx" ON "TopicPrerequisite"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Document_storageKey_key" ON "Document"("storageKey");

-- CreateIndex
CREATE INDEX "Document_userId_status_idx" ON "Document"("userId", "status");

-- CreateIndex
CREATE INDEX "Document_examId_idx" ON "Document"("examId");

-- CreateIndex
CREATE UNIQUE INDEX "Document_userId_contentHash_key" ON "Document"("userId", "contentHash");

-- CreateIndex
CREATE INDEX "DocumentChunk_userId_idx" ON "DocumentChunk"("userId");

-- CreateIndex
CREATE INDEX "DocumentChunk_search_idx" ON "DocumentChunk" USING GIN ("search");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentChunk_documentId_ordinal_key" ON "DocumentChunk"("documentId", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "StudyPlan_examId_key" ON "StudyPlan"("examId");

-- CreateIndex
CREATE UNIQUE INDEX "StudyPlan_activeVersionId_key" ON "StudyPlan"("activeVersionId");

-- CreateIndex
CREATE INDEX "StudyPlan_userId_idx" ON "StudyPlan"("userId");

-- CreateIndex
CREATE INDEX "StudyPlanVersion_userId_idx" ON "StudyPlanVersion"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "StudyPlanVersion_planId_versionNumber_key" ON "StudyPlanVersion"("planId", "versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "StudyPlanVersion_planId_inputHash_key" ON "StudyPlanVersion"("planId", "inputHash");

-- CreateIndex
CREATE INDEX "StudyTask_userId_scheduledDate_idx" ON "StudyTask"("userId", "scheduledDate");

-- CreateIndex
CREATE INDEX "StudyTask_versionId_scheduledDate_idx" ON "StudyTask"("versionId", "scheduledDate");

-- CreateIndex
CREATE UNIQUE INDEX "StudyTask_versionId_position_key" ON "StudyTask"("versionId", "position");

-- CreateIndex
CREATE INDEX "StudySession_userId_startedAt_idx" ON "StudySession"("userId", "startedAt");

-- CreateIndex
CREATE INDEX "Assessment_userId_examId_idx" ON "Assessment"("userId", "examId");

-- CreateIndex
CREATE UNIQUE INDEX "Assessment_userId_idempotencyKey_key" ON "Assessment"("userId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Question_assessmentId_position_key" ON "Question"("assessmentId", "position");

-- CreateIndex
CREATE INDEX "Attempt_userId_createdAt_idx" ON "Attempt"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Attempt_assessmentId_attemptNumber_idx" ON "Attempt"("assessmentId", "attemptNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Attempt_questionId_attemptNumber_key" ON "Attempt"("questionId", "attemptNumber");

-- CreateIndex
CREATE INDEX "ProgressRecord_userId_createdAt_idx" ON "ProgressRecord"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ProgressRecord_topicId_createdAt_idx" ON "ProgressRecord"("topicId", "createdAt");

-- CreateIndex
CREATE INDEX "AIRequest_userId_createdAt_idx" ON "AIRequest"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AIRequest_createdAt_idx" ON "AIRequest"("createdAt");

-- CreateIndex
CREATE INDEX "AIRequest_dedupeKey_status_idx" ON "AIRequest"("dedupeKey", "status");

-- CreateIndex
CREATE INDEX "AIUsageEvent_userId_createdAt_idx" ON "AIUsageEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentJob_status_runAfter_idx" ON "AgentJob"("status", "runAfter");

-- CreateIndex
CREATE INDEX "AgentJob_userId_createdAt_idx" ON "AgentJob"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentJob_userId_idempotencyKey_key" ON "AgentJob"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "AgentJobStep_jobId_idx" ON "AgentJobStep"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentJobStep_jobId_sequence_attempt_key" ON "AgentJobStep"("jobId", "sequence", "attempt");

-- CreateIndex
CREATE INDEX "AuditEvent_userId_createdAt_idx" ON "AuditEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_action_subjectKey_createdAt_idx" ON "AuditEvent"("action", "subjectKey", "createdAt");

-- CreateIndex
CREATE INDEX "Note_userId_updatedAt_idx" ON "Note"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Note_userId_slug_key" ON "Note"("userId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "NoteVersion_noteId_version_key" ON "NoteVersion"("noteId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "VaultFile_userId_relativePath_key" ON "VaultFile"("userId", "relativePath");

-- CreateIndex
CREATE UNIQUE INDEX "MemoryItem_userId_category_key_key" ON "MemoryItem"("userId", "category", "key");

-- CreateIndex
CREATE INDEX "ChatThread_userId_updatedAt_idx" ON "ChatThread"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "ChatMessage_threadId_createdAt_idx" ON "ChatMessage"("threadId", "createdAt");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LearnerProfile" ADD CONSTRAINT "LearnerProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Exam" ADD CONSTRAINT "Exam_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subject" ADD CONSTRAINT "Subject_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyllabusTopic" ADD CONSTRAINT "SyllabusTopic_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyllabusTopic" ADD CONSTRAINT "SyllabusTopic_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyllabusTopic" ADD CONSTRAINT "SyllabusTopic_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "SyllabusTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TopicPrerequisite" ADD CONSTRAINT "TopicPrerequisite_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "SyllabusTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TopicPrerequisite" ADD CONSTRAINT "TopicPrerequisite_prerequisiteId_fkey" FOREIGN KEY ("prerequisiteId") REFERENCES "SyllabusTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentChunk" ADD CONSTRAINT "DocumentChunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyPlan" ADD CONSTRAINT "StudyPlan_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyPlan" ADD CONSTRAINT "StudyPlan_activeVersionId_fkey" FOREIGN KEY ("activeVersionId") REFERENCES "StudyPlanVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyPlanVersion" ADD CONSTRAINT "StudyPlanVersion_planId_fkey" FOREIGN KEY ("planId") REFERENCES "StudyPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyTask" ADD CONSTRAINT "StudyTask_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "StudyPlanVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyTask" ADD CONSTRAINT "StudyTask_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "SyllabusTopic"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudySession" ADD CONSTRAINT "StudySession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudySession" ADD CONSTRAINT "StudySession_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudySession" ADD CONSTRAINT "StudySession_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "SyllabusTopic"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudySession" ADD CONSTRAINT "StudySession_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "StudyTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Question" ADD CONSTRAINT "Question_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "Assessment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Question" ADD CONSTRAINT "Question_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "SyllabusTopic"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attempt" ADD CONSTRAINT "Attempt_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "Question"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attempt" ADD CONSTRAINT "Attempt_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "Assessment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgressRecord" ADD CONSTRAINT "ProgressRecord_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "SyllabusTopic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgressRecord" ADD CONSTRAINT "ProgressRecord_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIRequest" ADD CONSTRAINT "AIRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIUsageEvent" ADD CONSTRAINT "AIUsageEvent_aiRequestId_fkey" FOREIGN KEY ("aiRequestId") REFERENCES "AIRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentJob" ADD CONSTRAINT "AgentJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentJobStep" ADD CONSTRAINT "AgentJobStep_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "AgentJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "SyllabusTopic"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NoteVersion" ADD CONSTRAINT "NoteVersion_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaultFile" ADD CONSTRAINT "VaultFile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemoryItem" ADD CONSTRAINT "MemoryItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatThread" ADD CONSTRAINT "ChatThread_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatThread" ADD CONSTRAINT "ChatThread_examId_fkey" FOREIGN KEY ("examId") REFERENCES "Exam"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "ChatThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- ─────────────────────────────────────────────────────────────────────────────
-- Hand-written additions (not expressible in schema.prisma)
-- ─────────────────────────────────────────────────────────────────────────────

-- Full-text search vector: heading (A, english), text (B, english) and unstemmed text (D, simple)
-- so both stemmed English matches and exact tokens in other languages are found.
DROP INDEX "DocumentChunk_search_idx";
ALTER TABLE "DocumentChunk" DROP COLUMN "search";
ALTER TABLE "DocumentChunk" ADD COLUMN "search" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english'::regconfig, coalesce("headingPath", '')), 'A') ||
  setweight(to_tsvector('english'::regconfig, coalesce("text", '')), 'B') ||
  setweight(to_tsvector('simple'::regconfig, coalesce("text", '')), 'D')
) STORED;
CREATE INDEX "DocumentChunk_search_idx" ON "DocumentChunk" USING GIN ("search");

-- Integrity constraints
ALTER TABLE "LearnerProfile" ADD CONSTRAINT "LearnerProfile_weekdayMinutes_check"
  CHECK (cardinality("weekdayMinutes") = 7 AND 0 <= ALL ("weekdayMinutes") AND 1440 >= ALL ("weekdayMinutes"));
ALTER TABLE "LearnerProfile" ADD CONSTRAINT "LearnerProfile_preferredSessionMinutes_check"
  CHECK ("preferredSessionMinutes" BETWEEN 10 AND 480);
ALTER TABLE "Exam" ADD CONSTRAINT "Exam_weekdayMinutes_check"
  CHECK (cardinality("weekdayMinutes") IN (0, 7) AND 0 <= ALL ("weekdayMinutes") AND 1440 >= ALL ("weekdayMinutes"));
ALTER TABLE "Exam" ADD CONSTRAINT "Exam_version_check" CHECK ("version" >= 1);
ALTER TABLE "Subject" ADD CONSTRAINT "Subject_officialWeight_check"
  CHECK ("officialWeight" IS NULL OR ("officialWeight" >= 0 AND "officialWeight" <= 100));
ALTER TABLE "SyllabusTopic" ADD CONSTRAINT "SyllabusTopic_difficulty_check" CHECK ("difficulty" BETWEEN 1 AND 5);
ALTER TABLE "SyllabusTopic" ADD CONSTRAINT "SyllabusTopic_mastery_check" CHECK ("mastery" >= 0 AND "mastery" <= 1);
ALTER TABLE "SyllabusTopic" ADD CONSTRAINT "SyllabusTopic_estimatedMinutes_check" CHECK ("estimatedMinutes" BETWEEN 5 AND 10000);
ALTER TABLE "SyllabusTopic" ADD CONSTRAINT "SyllabusTopic_officialWeight_check"
  CHECK ("officialWeight" IS NULL OR ("officialWeight" >= 0 AND "officialWeight" <= 100));
ALTER TABLE "SyllabusTopic" ADD CONSTRAINT "SyllabusTopic_parent_not_self_check" CHECK ("parentId" IS NULL OR "parentId" <> "id");
ALTER TABLE "TopicPrerequisite" ADD CONSTRAINT "TopicPrerequisite_not_self_check" CHECK ("topicId" <> "prerequisiteId");
ALTER TABLE "Document" ADD CONSTRAINT "Document_sizeBytes_check" CHECK ("sizeBytes" > 0);
ALTER TABLE "DocumentChunk" ADD CONSTRAINT "DocumentChunk_pages_check"
  CHECK ("pageStart" IS NULL OR ("pageStart" >= 1 AND "pageEnd" >= "pageStart"));
ALTER TABLE "StudyPlanVersion" ADD CONSTRAINT "StudyPlanVersion_minutes_check"
  CHECK ("requiredMinutes" >= 0 AND "availableMinutes" >= 0 AND "scheduledMinutes" >= 0);
ALTER TABLE "StudyTask" ADD CONSTRAINT "StudyTask_plannedMinutes_check" CHECK ("plannedMinutes" > 0);
ALTER TABLE "StudySession" ADD CONSTRAINT "StudySession_duration_check"
  CHECK ("durationMinutes" IS NULL OR "durationMinutes" BETWEEN 0 AND 1440);
ALTER TABLE "StudySession" ADD CONSTRAINT "StudySession_focusRating_check"
  CHECK ("focusRating" IS NULL OR "focusRating" BETWEEN 1 AND 5);
ALTER TABLE "Question" ADD CONSTRAINT "Question_maxPoints_check" CHECK ("maxPoints" > 0);
ALTER TABLE "Question" ADD CONSTRAINT "Question_mcq_check"
  CHECK ("type" <> 'MCQ' OR ("correctOptionIndex" IS NOT NULL AND "correctOptionIndex" >= 0 AND "correctOptionIndex" < cardinality("options")));
ALTER TABLE "Attempt" ADD CONSTRAINT "Attempt_score_check" CHECK ("score" IS NULL OR ("score" >= 0 AND "score" <= "maxScore"));
ALTER TABLE "Attempt" ADD CONSTRAINT "Attempt_attemptNumber_check" CHECK ("attemptNumber" >= 1);
ALTER TABLE "ProgressRecord" ADD CONSTRAINT "ProgressRecord_mastery_check"
  CHECK ("masteryBefore" BETWEEN 0 AND 1 AND "masteryAfter" BETWEEN 0 AND 1);
ALTER TABLE "AgentJob" ADD CONSTRAINT "AgentJob_attempts_check" CHECK ("attempts" >= 0 AND "maxAttempts" >= 1);

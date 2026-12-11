"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, RotateCcw, Sparkles, XCircle } from "lucide-react";
import { AiUnavailableNotice, useAiConsent } from "@/components/app/ai";
import { ErrorState, LoadingState, PageBody, PageHeader, Spinner } from "@/components/app/page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { AssessmentDto, QuestionDto, SubmissionResultDto } from "@/contracts/assessments";
import { useApi } from "@/hooks/use-api";
import { api, ApiError, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";

type Answers = Record<string, { selectedOptionIndex?: number | null; response?: string }>;

function SelfEvaluate({ q, onDone }: { q: QuestionDto; onDone: (r: SubmissionResultDto) => void }) {
  const [points, setPoints] = useState<Record<string, number>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setPending(true);
    setError(null);
    try {
      onDone(
        await api<SubmissionResultDto>(`/api/attempts/${q.latestAttempt!.id}/self-evaluate`, {
          body: { criteria: q.rubric.map((c) => ({ criterionId: c.id, points: points[c.id] ?? 0 })) },
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }
  return (
    <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50/60 p-3 dark:border-amber-800 dark:bg-amber-950/30">
      <p className="mb-2 text-sm font-medium">Score your answer against the rubric</p>
      <ul className="flex flex-col gap-2">
        {q.rubric.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor={`${q.id}-${c.id}`} className="flex-1">
              {c.description}
            </label>
            <Input
              id={`${q.id}-${c.id}`}
              type="number"
              min={0}
              max={c.points}
              step={0.5}
              value={points[c.id] ?? 0}
              onChange={(e) =>
                setPoints({ ...points, [c.id]: Math.max(0, Math.min(c.points, Number(e.target.value) || 0)) })
              }
              className="w-20"
            />
            <span className="text-muted-foreground">/ {c.points}</span>
          </li>
        ))}
      </ul>
      {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}
      <Button size="sm" className="mt-3" onClick={submit} disabled={pending}>
        {pending ? <Spinner /> : null} Save my score
      </Button>
    </div>
  );
}

function Result({ q, onSelfEval }: { q: QuestionDto; onSelfEval: (r: SubmissionResultDto) => void }) {
  const a = q.latestAttempt;
  if (!a) return null;
  return (
    <div className="mt-3 flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {a.score !== null ? (
          <Badge variant={a.score >= a.maxScore * 0.6 ? "success" : "warning"}>
            {a.score >= a.maxScore * 0.6 ? <CheckCircle2 aria-hidden /> : <XCircle aria-hidden />}
            {a.score} / {a.maxScore}
          </Badge>
        ) : (
          <Badge variant="warning">Awaiting your evaluation</Badge>
        )}
        <span className="text-xs text-muted-foreground">
          {a.evaluationMethod === "AI"
            ? "Evaluated by AI against the rubric"
            : a.evaluationMethod === "SELF"
              ? "Self-evaluated"
              : a.evaluationMethod === "DETERMINISTIC"
                ? "Scored automatically"
                : ""}
        </span>
      </div>
      {a.feedback ? <p>{a.feedback}</p> : null}
      {a.criteriaScores.length && a.status === "EVALUATED" ? (
        <ul className="list-disc pl-5 text-muted-foreground">
          {a.criteriaScores.map((c) => {
            const r = q.rubric.find((x) => x.id === c.criterionId);
            return (
              <li key={c.criterionId}>
                {r?.description ?? c.criterionId}: {c.points} / {r?.points ?? "?"}
                {c.comment ? ` — ${c.comment}` : ""}
              </li>
            );
          })}
        </ul>
      ) : null}
      {q.modelAnswer ? (
        <details>
          <summary className="cursor-pointer text-primary">Model answer</summary>
          <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{q.modelAnswer}</p>
        </details>
      ) : null}
      {a.status === "NEEDS_SELF_EVALUATION" ? <SelfEvaluate q={q} onDone={onSelfEval} /> : null}
    </div>
  );
}

export function AssessmentView() {
  const { id } = useParams<{ id: string }>();
  const { data: a, error, loading, reload, setData } = useApi<AssessmentDto>(`/api/assessments/${id}`);
  const { withConsent, dialog } = useAiConsent();
  const [answers, setAnswers] = useState<Answers>({});
  const [retake, setRetake] = useState(false);
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [result, setResult] = useState<SubmissionResultDto | null>(null);

  const answering = a && (a.submissionCount === 0 || retake);
  const descriptive = a?.questions.some((q) => q.type !== "MCQ") ?? false;

  async function submit(evaluation: "self" | "ai") {
    if (!a) return;
    setPending(true);
    setSubmitError(null);
    try {
      const r = await api<SubmissionResultDto>(`/api/assessments/${a.id}/submit`, {
        body: {
          expectedSubmissionCount: a.submissionCount,
          evaluation,
          answers: a.questions.map((q) => ({
            questionId: q.id,
            selectedOptionIndex: answers[q.id]?.selectedOptionIndex ?? null,
            response: answers[q.id]?.response ?? "",
          })),
        },
      });
      setResult(r);
      setData(r.assessment);
      setRetake(false);
      setAnswers({});
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      setSubmitError(e);
    } finally {
      setPending(false);
    }
  }

  function onSelfEval(r: SubmissionResultDto) {
    setResult(r);
    setData(r.assessment);
  }

  return (
    <PageBody className="max-w-3xl">
      {dialog}
      <ErrorState error={error} onRetry={reload} />
      {loading ? <LoadingState /> : null}
      {a ? (
        <>
          <PageHeader
            title={a.title}
            description={`${a.questionCount} questions${a.submissionCount ? ` · attempt ${a.submissionCount}` : ""}`}
            actions={
              a.submissionCount > 0 && !retake ? (
                <Button variant="outline" onClick={() => setRetake(true)}>
                  <RotateCcw aria-hidden /> Retake
                </Button>
              ) : null
            }
          />
          {result ? (
            <Alert variant={result.recommendAdaptPlan ? "warning" : "success"} aria-live="polite">
              <AlertTitle>
                {a.status === "EVALUATED"
                  ? `Score: ${a.lastScore} / ${a.lastMaxScore}`
                  : `${result.pendingSelfEvaluation} answer(s) left to evaluate`}
              </AlertTitle>
              <AlertDescription className="flex flex-col gap-1">
                {result.aiEvaluationError ? (
                  <span>
                    AI evaluation was unavailable ({result.aiEvaluationError.message}). Score your answers
                    with the rubric below.
                  </span>
                ) : null}
                {result.masteryChanges.map((m) => (
                  <span key={m.topicId}>
                    {m.topicTitle}: mastery {Math.round(m.before * 100)}% → {Math.round(m.after * 100)}%
                    {m.regression ? " (dropped)" : ""}
                  </span>
                ))}
                {result.adaptedPlanVersionId ? (
                  <span>
                    Your plan was adapted to add practice for weak topics.{" "}
                    <Link className="underline" href={`/exams/${a.examId}?tab=roadmap`}>
                      View the roadmap
                    </Link>
                  </span>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          <ol className="flex flex-col gap-4">
            {a.questions.map((q, i) => (
              <li key={q.id}>
                <Card>
                  <CardHeader>
                    <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                      <span>Question {i + 1}</span>
                      {q.topicTitle ? <Badge variant="outline">{q.topicTitle}</Badge> : null}
                      <span className="font-normal text-muted-foreground">{q.maxPoints} pt</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm whitespace-pre-wrap">{q.prompt}</p>
                    {q.type === "MCQ" ? (
                      <fieldset className="mt-3 flex flex-col gap-2" disabled={!answering}>
                        <legend className="sr-only">Options for question {i + 1}</legend>
                        {q.options.map((o, oi) => {
                          const chosen = answering
                            ? answers[q.id]?.selectedOptionIndex === oi
                            : q.latestAttempt?.selectedOptionIndex === oi;
                          const correct = !answering && q.correctOptionIndex === oi;
                          return (
                            <label
                              key={oi}
                              className={cn(
                                "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm",
                                chosen && "border-primary",
                                correct && "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30",
                                !answering && chosen && !correct && "border-destructive bg-destructive/5",
                              )}
                            >
                              <input
                                type="radio"
                                name={`q-${q.id}`}
                                className="accent-primary"
                                checked={chosen}
                                onChange={() =>
                                  setAnswers({ ...answers, [q.id]: { selectedOptionIndex: oi } })
                                }
                              />
                              {o}
                            </label>
                          );
                        })}
                      </fieldset>
                    ) : answering ? (
                      <Textarea
                        className="mt-3"
                        rows={q.type === "LONG" ? 8 : 4}
                        aria-label={`Answer to question ${i + 1}`}
                        maxLength={10000}
                        value={answers[q.id]?.response ?? ""}
                        onChange={(e) => setAnswers({ ...answers, [q.id]: { response: e.target.value } })}
                      />
                    ) : q.latestAttempt?.response ? (
                      <p className="mt-3 rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap">
                        {q.latestAttempt.response}
                      </p>
                    ) : null}
                    {!answering ? <Result q={q} onSelfEval={onSelfEval} /> : null}
                    {q.sources.length ? (
                      <p className="mt-3 text-xs text-muted-foreground">
                        Based on:{" "}
                        {q.sources.map((s, si) => (
                          <span key={s.chunkId}>
                            {si ? ", " : ""}
                            <Link
                              className="underline"
                              href={`/documents/${s.documentId}?chunk=${s.chunkId}`}
                            >
                              {s.documentTitle}
                              {s.pageStart !== null ? ` p. ${s.pageStart}` : ""}
                            </Link>
                          </span>
                        ))}
                      </p>
                    ) : null}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ol>
          {answering ? (
            <div className="flex flex-col gap-3">
              <AiUnavailableNotice error={submitError} />
              {submitError && !(submitError instanceof ApiError && submitError.code.startsWith("AI_")) ? (
                <Alert variant="destructive">
                  <AlertDescription>{errorMessage(submitError)}</AlertDescription>
                </Alert>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => submit("self")} disabled={pending}>
                  {pending ? <Spinner /> : null} Submit{descriptive ? " and self-evaluate" : ""}
                </Button>
                {descriptive ? (
                  <Button
                    variant="outline"
                    onClick={() => withConsent(() => void submit("ai"))}
                    disabled={pending}
                  >
                    <Sparkles aria-hidden /> Submit and evaluate with AI
                  </Button>
                ) : null}
                {retake ? (
                  <Button variant="ghost" onClick={() => setRetake(false)}>
                    Cancel retake
                  </Button>
                ) : null}
              </div>
              {descriptive ? (
                <p className="text-xs text-muted-foreground">
                  Multiple-choice answers are always scored automatically. AI evaluation sends your written
                  answers, the questions and model answers to Gemini; the app caps every score at the rubric
                  maximum.
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </PageBody>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Sparkles, Wand2 } from "lucide-react";
import { AiUnavailableNotice, useAiConsent } from "@/components/app/ai";
import { EmptyState, ErrorState, LoadingState, Spinner } from "@/components/app/page";
import { ExamPicker } from "@/components/features/exam-picker";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { AssessmentDto, AssessmentSummaryDto } from "@/contracts/assessments";
import type { SyllabusDto } from "@/contracts/syllabus";
import { useApi } from "@/hooks/use-api";
import { api, ApiError, errorMessage, withQuery } from "@/lib/api";

const ORIGIN = { MANUAL: "Manual", DETERMINISTIC: "Generated", AI: "AI" } as const;

export function AssessmentsPanel({ examId: fixedExam }: { examId?: string }) {
  const router = useRouter();
  const [examId, setExamId] = useState(fixedExam ?? "");
  const list = useApi<AssessmentSummaryDto[]>(examId ? withQuery("/api/assessments", { examId }) : null);
  const syllabus = useApi<SyllabusDto>(examId ? `/api/exams/${examId}/syllabus` : null);
  const { withConsent, dialog } = useAiConsent();
  const [topicId, setTopicId] = useState("");
  const [count, setCount] = useState(5);
  const [types, setTypes] = useState<Array<"MCQ" | "SHORT" | "LONG">>(["MCQ", "SHORT"]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const topics =
    syllabus.data?.subjects.flatMap((s) => s.topics.map((t) => ({ ...t, subject: s.name }))) ?? [];

  async function generate(method: "deterministic" | "ai" | "auto") {
    setPending(true);
    setError(null);
    try {
      const a = await api<AssessmentDto>("/api/assessments/generate", {
        body: {
          examId,
          topicIds: topicId ? [topicId] : undefined,
          questionCount: count,
          types,
          method,
          idempotencyKey: crypto.randomUUID(),
        },
      });
      router.push(`/assessments/${a.id}`);
    } catch (e) {
      setError(e);
      setPending(false);
    }
  }

  function toggleType(t: "MCQ" | "SHORT" | "LONG") {
    setTypes((cur) => (cur.includes(t) ? (cur.length > 1 ? cur.filter((x) => x !== t) : cur) : [...cur, t]));
  }

  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <Card>
        <CardHeader>
          <CardTitle>New practice quiz</CardTitle>
          <CardDescription>
            Questions come from your syllabus and uploaded material. Without a topic, your weakest topics are
            used.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            {!fixedExam ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="asm-exam">Exam</Label>
                <ExamPicker id="asm-exam" value={examId} onChange={setExamId} />
              </div>
            ) : null}
            <div className="flex flex-col gap-2">
              <Label htmlFor="asm-topic">Topic</Label>
              <NativeSelect
                id="asm-topic"
                value={topicId}
                onChange={(e) => setTopicId(e.target.value)}
                className="w-64"
              >
                <option value="">Weakest topics (automatic)</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.subject} › {t.title}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="asm-count">Questions</Label>
              <Input
                id="asm-count"
                type="number"
                min={1}
                max={20}
                value={count}
                onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                className="w-20"
              />
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">Types</legend>
              <div className="flex gap-3 text-sm">
                {(["MCQ", "SHORT", "LONG"] as const).map((t) => (
                  <label key={t} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={types.includes(t)}
                      onChange={() => toggleType(t)}
                    />
                    {t === "MCQ" ? "Multiple choice" : t === "SHORT" ? "Short answer" : "Long answer"}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => generate("deterministic")} disabled={!examId || pending}>
              {pending ? <Spinner /> : <Wand2 aria-hidden />} Generate (no AI)
            </Button>
            <Button
              variant="outline"
              onClick={() => withConsent(() => void generate("ai"))}
              disabled={!examId || pending}
            >
              <Sparkles aria-hidden /> Generate with AI
            </Button>
          </div>
          <AiUnavailableNotice error={error} />
          {error && !(error instanceof ApiError && error.code.startsWith("AI_")) ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(error)}</AlertDescription>
            </Alert>
          ) : null}
        </CardContent>
      </Card>

      <section aria-labelledby="asm-list" className="flex flex-col gap-3">
        <h2 id="asm-list" className="text-lg font-semibold">
          Your assessments
        </h2>
        <ErrorState error={list.error} onRetry={list.reload} />
        {list.loading ? <LoadingState rows={2} /> : null}
        {list.data && !list.data.length ? (
          <EmptyState title="No assessments yet" description="Generate a practice quiz above." />
        ) : null}
        {list.data?.length ? (
          <ul className="flex flex-col divide-y rounded-lg border">
            {list.data.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-3 py-3">
                <div className="min-w-0 flex-1">
                  <Link href={`/assessments/${a.id}`} className="font-medium hover:underline">
                    {a.title}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {a.questionCount} questions · {new Date(a.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <Badge variant="outline">{ORIGIN[a.origin]}</Badge>
                {a.status === "EVALUATED" && a.lastMaxScore ? (
                  <Badge variant={a.lastScore! / a.lastMaxScore >= 0.6 ? "success" : "warning"}>
                    {a.lastScore} / {a.lastMaxScore}
                  </Badge>
                ) : a.status === "SUBMITTED" ? (
                  <Badge variant="warning">Needs self-evaluation</Badge>
                ) : (
                  <Badge variant="secondary">Not taken</Badge>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

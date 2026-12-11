"use client";

import { useEffect, useState } from "react";
import { Play, Square, X } from "lucide-react";
import { EmptyState, ErrorState, LoadingState, PageBody, PageHeader, Spinner } from "@/components/app/page";
import { ExamPicker } from "@/components/features/exam-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { StudySessionDto } from "@/contracts/study";
import type { SyllabusDto } from "@/contracts/syllabus";
import { useApi } from "@/hooks/use-api";
import { api, errorMessage } from "@/lib/api";

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
}

export function StudyView() {
  const sessions = useApi<StudySessionDto[]>("/api/study-sessions?limit=30");
  const active = sessions.data?.find((s) => s.status === "ACTIVE") ?? null;
  const now = useNow(!!active);
  const [examId, setExamId] = useState("");
  const [topicId, setTopicId] = useState("");
  const syllabus = useApi<SyllabusDto>(examId && !active ? `/api/exams/${examId}/syllabus` : null);
  const [focus, setFocus] = useState(3);
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setPending(true);
    setError(null);
    try {
      await api("/api/study-sessions", {
        body: { examId: examId || undefined, topicId: topicId || undefined },
      });
      await sessions.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  async function finish(action: "complete" | "abandon") {
    if (!active) return;
    if (action === "abandon" && !window.confirm("Abandon this session? It won't count as study time."))
      return;
    setPending(true);
    setError(null);
    try {
      await api(`/api/study-sessions/${active.id}`, {
        method: "PATCH",
        body: action === "complete" ? { action, focusRating: focus, notes: notes || undefined } : { action },
      });
      setNotes("");
      await sessions.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  const history = sessions.data?.filter((s) => s.status !== "ACTIVE") ?? [];
  return (
    <PageBody className="max-w-3xl">
      <PageHeader
        title="Study session"
        description="Time a focused session. Completing it records study time and ticks off the linked plan task."
      />
      <ErrorState error={sessions.error} onRetry={sessions.reload} />
      {sessions.loading ? <LoadingState rows={2} /> : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {sessions.data && active ? (
        <Card>
          <CardHeader>
            <CardTitle>In progress</CardTitle>
            <CardDescription>
              {active.taskId ? "Linked to a task in your plan." : "Free study session."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <p
              className="text-5xl font-semibold tabular-nums"
              role="timer"
              aria-live="off"
              aria-label="Elapsed time"
            >
              {clock(now - new Date(active.startedAt).getTime())}
            </p>
            <div className="flex flex-col gap-2">
              <Label htmlFor="focus">How focused were you?</Label>
              <NativeSelect
                id="focus"
                value={focus}
                onChange={(e) => setFocus(Number(e.target.value))}
                className="w-56"
              >
                <option value={1}>1 — very distracted</option>
                <option value={2}>2</option>
                <option value={3}>3 — okay</option>
                <option value={4}>4</option>
                <option value={5}>5 — deep focus</option>
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="notes">Notes (optional)</Label>
              <Textarea
                id="notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={4000}
                rows={3}
              />
            </div>
            <div className="flex gap-2">
              <Button onClick={() => finish("complete")} disabled={pending}>
                {pending ? <Spinner /> : <Square aria-hidden />} Finish session
              </Button>
              <Button variant="outline" onClick={() => finish("abandon")} disabled={pending}>
                <X aria-hidden /> Abandon
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : sessions.data ? (
        <Card>
          <CardHeader>
            <CardTitle>Start a session</CardTitle>
            <CardDescription>
              Or start one from a task on the Today page to link it to your plan.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="study-exam">Exam</Label>
              <ExamPicker
                id="study-exam"
                value={examId}
                onChange={(v) => {
                  setExamId(v);
                  setTopicId("");
                }}
                allowAll
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="study-topic">Topic (optional)</Label>
              <NativeSelect
                id="study-topic"
                value={topicId}
                onChange={(e) => setTopicId(e.target.value)}
                disabled={!examId}
                className="w-64"
              >
                <option value="">Any</option>
                {syllabus.data?.subjects.flatMap((s) =>
                  s.topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {s.name} › {t.title}
                    </option>
                  )),
                )}
              </NativeSelect>
            </div>
            <Button onClick={start} disabled={pending}>
              {pending ? <Spinner /> : <Play aria-hidden />} Start
            </Button>
          </CardContent>
        </Card>
      ) : null}
      <section aria-labelledby="history" className="flex flex-col gap-3">
        <h2 id="history" className="text-lg font-semibold">
          Recent sessions
        </h2>
        {sessions.data && !history.length ? <EmptyState title="No sessions yet" /> : null}
        {history.length ? (
          <ul className="flex flex-col divide-y rounded-lg border">
            {history.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <span className="flex-1">{new Date(s.startedAt).toLocaleString()}</span>
                {s.focusRating ? (
                  <span className="text-muted-foreground">focus {s.focusRating}/5</span>
                ) : null}
                <span className="tabular-nums">{s.durationMinutes ?? 0} min</span>
                <Badge variant={s.status === "COMPLETED" ? "success" : "secondary"}>
                  {s.status.toLowerCase()}
                </Badge>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </PageBody>
  );
}

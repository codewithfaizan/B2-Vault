"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Play, SkipForward } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { StudyTaskDto } from "@/contracts/planning";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";

const KIND: Record<StudyTaskDto["kind"], string> = {
  LEARN: "Learn",
  PRACTICE: "Practice",
  REVISE: "Revise",
  MOCK_EXAM: "Mock exam",
};

export function TaskList({
  tasks,
  today,
  onChanged,
  showExam = false,
  showDate = false,
}: {
  tasks: StudyTaskDto[];
  today?: string;
  onChanged?: (t: StudyTaskDto) => void;
  showExam?: boolean;
  showDate?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function setStatus(t: StudyTaskDto, status: StudyTaskDto["status"]) {
    setBusy(t.id);
    setError(null);
    try {
      onChanged?.(await api<StudyTaskDto>(`/api/tasks/${t.id}`, { method: "PATCH", body: { status } }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function start(t: StudyTaskDto) {
    setBusy(t.id);
    setError(null);
    try {
      await api("/api/study-sessions", {
        body: { taskId: t.id, examId: t.examId, topicId: t.topicId ?? undefined },
      });
      router.push("/study");
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <ul className="flex flex-col divide-y rounded-lg border">
        {tasks.map((t) => {
          const overdue = today && t.status === "PENDING" && t.scheduledDate < today;
          const done = t.status === "DONE";
          return (
            <li key={t.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={done}
                disabled={busy === t.id}
                onChange={() => setStatus(t, done ? "PENDING" : "DONE")}
                aria-label={`Mark "${t.title}" as ${done ? "not done" : "done"}`}
              />
              <div className="min-w-0 flex-1">
                <p
                  className={cn(
                    "text-sm font-medium",
                    done && "text-muted-foreground line-through",
                    t.status === "SKIPPED" && "text-muted-foreground",
                  )}
                >
                  {t.title}
                </p>
                <p className="text-xs text-muted-foreground">
                  {[
                    showDate ? t.scheduledDate : null,
                    showExam ? t.examName : null,
                    `${t.plannedMinutes} min`,
                    t.rationale,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <Badge variant="outline">{KIND[t.kind]}</Badge>
              {overdue ? <Badge variant="warning">Overdue</Badge> : null}
              {t.status === "SKIPPED" ? <Badge variant="secondary">Skipped</Badge> : null}
              {t.status === "PENDING" ? (
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => start(t)} disabled={busy === t.id}>
                    <Play aria-hidden /> Start
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setStatus(t, "SKIPPED")}
                    disabled={busy === t.id}
                    aria-label={`Skip "${t.title}"`}
                  >
                    <SkipForward aria-hidden />
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

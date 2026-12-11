"use client";

import { useState } from "react";
import { RefreshCw, Sparkles, Wand2 } from "lucide-react";
import { AiUnavailableNotice, useAiConsent } from "@/components/app/ai";
import { Markdown } from "@/components/app/markdown";
import { EmptyState, ErrorState, LoadingState, Spinner } from "@/components/app/page";
import { TaskList } from "@/components/features/task-list";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { GeneratePlanResultDto, PlanDto, PlanVersionDetailDto } from "@/contracts/planning";
import { useApi } from "@/hooks/use-api";
import { api, ApiError, errorMessage } from "@/lib/api";

const FEAS = {
  FEASIBLE: { label: "Feasible", variant: "success" },
  TIGHT: { label: "Tight", variant: "warning" },
  INFEASIBLE: { label: "Not feasible", variant: "destructive" },
} as const;

const REASON = {
  INITIAL: "First plan",
  REGENERATED: "Regenerated",
  ADAPTED: "Adapted to progress",
  DATE_CHANGED: "Exam date changed",
};

function hours(min: number) {
  return min >= 120 ? `${Math.round(min / 6) / 10} h` : `${min} min`;
}

export function RoadmapTab({ examId }: { examId: string }) {
  const plan = useApi<PlanDto>(`/api/exams/${examId}/plan`);
  const { withConsent, dialog } = useAiConsent();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const v = plan.data?.activeVersion ?? null;

  async function run(key: string, fn: () => Promise<string | null>) {
    setPending(key);
    setError(null);
    setMessage(null);
    try {
      setMessage(await fn());
      await plan.reload();
    } catch (e) {
      setError(e);
    } finally {
      setPending(null);
    }
  }

  const generate = (activate: boolean) =>
    run("generate", async () => {
      const r = await api<GeneratePlanResultDto>(`/api/exams/${examId}/plan/versions`, {
        body: { activate },
      });
      if (!r.created)
        return "Your syllabus, availability and progress haven't changed, so the current plan still applies.";
      return r.version.isActive
        ? `Version ${r.version.versionNumber} is now active.`
        : `Version ${r.version.versionNumber} was created. Activate it below to use it.`;
    });

  const adapt = () =>
    run("adapt", async () => {
      const r = await api<GeneratePlanResultDto>(`/api/exams/${examId}/plan/adapt`, { method: "POST" });
      return r.created
        ? `Adapted plan (version ${r.version.versionNumber}) is now active.`
        : "The plan is already up to date.";
    });

  const activate = (id: string) =>
    run(`activate-${id}`, async () => {
      const r = await api<PlanVersionDetailDto>(`/api/plan-versions/${id}/activate`, { method: "POST" });
      return `Version ${r.versionNumber} is now active.`;
    });

  const explain = (id: string, regenerate = false) =>
    withConsent(
      () =>
        void run("explain", async () => {
          await api(`/api/plan-versions/${id}/explain`, { body: { regenerate } });
          return null;
        }),
    );

  const tasks = v?.tasks ?? [];
  const today = new Date().toLocaleDateString("en-CA");
  const visible = showAll
    ? tasks
    : tasks.filter((t) => t.scheduledDate >= today || t.status === "PENDING").slice(0, 40);

  return (
    <div className="flex flex-col gap-4">
      {dialog}
      <ErrorState error={plan.error} onRetry={plan.reload} />
      {plan.loading ? <LoadingState /> : null}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => generate(!v)} disabled={!!pending}>
          {pending === "generate" ? <Spinner /> : <Wand2 aria-hidden />}{" "}
          {v ? "Regenerate roadmap" : "Generate roadmap"}
        </Button>
        {v ? (
          <Button variant="outline" onClick={adapt} disabled={!!pending}>
            {pending === "adapt" ? <Spinner /> : <RefreshCw aria-hidden />} Adapt to my progress
          </Button>
        ) : null}
      </div>
      {message ? (
        <Alert variant="info" aria-live="polite">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      ) : null}
      <AiUnavailableNotice error={error} />
      {error && !(error instanceof ApiError && error.isAiUnavailable) ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(error)}</AlertDescription>
        </Alert>
      ) : null}
      {plan.data && !v ? (
        <EmptyState
          title="No roadmap yet"
          description="The planner schedules your topics day by day within your availability, respecting prerequisites, with revision and a mock exam before the exam date."
        />
      ) : null}
      {v ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                Version {v.versionNumber}
                <Badge variant={FEAS[v.feasibility].variant}>{FEAS[v.feasibility].label}</Badge>
                <span className="text-sm font-normal text-muted-foreground">{REASON[v.reason]}</span>
              </CardTitle>
              <CardDescription>{v.summary}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid gap-3 text-sm sm:grid-cols-3">
                <div>
                  <p className="text-muted-foreground">Needed</p>
                  <p className="font-medium">{hours(v.requiredMinutes)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Available until the exam</p>
                  <p className="font-medium">{hours(v.availableMinutes)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Progress</p>
                  <p className="font-medium">
                    {v.doneCount} of {v.taskCount} tasks
                  </p>
                  <Progress
                    value={v.taskCount ? (v.doneCount / v.taskCount) * 100 : 0}
                    aria-label="Plan progress"
                    className="mt-1"
                  />
                </div>
              </div>
              {v.warnings.length ? (
                <Alert variant={v.feasibility === "INFEASIBLE" ? "destructive" : "warning"}>
                  <AlertTitle>Things to know</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc pl-5">
                      {v.warnings.map((w) => (
                        <li key={w.code}>{w.message}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
              <div>
                {v.aiExplanation ? (
                  <div className="rounded-lg border bg-muted/40 p-3">
                    <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Sparkles className="size-3.5" aria-hidden /> AI explanation (advisory — the schedule
                      itself is computed by the app)
                    </p>
                    <Markdown>{v.aiExplanation}</Markdown>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => explain(v.id, true)}
                      disabled={!!pending}
                    >
                      Regenerate explanation
                    </Button>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => explain(v.id)} disabled={!!pending}>
                    {pending === "explain" ? <Spinner /> : <Sparkles aria-hidden />} Explain this plan with AI
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle>Schedule</CardTitle>
              <Button size="sm" variant="ghost" onClick={() => setShowAll(!showAll)} aria-pressed={showAll}>
                {showAll ? "Show upcoming only" : "Show all days"}
              </Button>
            </CardHeader>
            <CardContent>
              {visible.length ? (
                <TaskList tasks={visible} today={today} showDate onChanged={() => void plan.reload()} />
              ) : (
                <p className="text-sm text-muted-foreground">No tasks.</p>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
      {plan.data && plan.data.versions.length > 1 ? (
        <Card>
          <CardHeader>
            <CardTitle>Version history</CardTitle>
            <CardDescription>
              Every plan is kept. You can switch back to an earlier version at any time.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y rounded-lg border">
              {plan.data.versions.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="font-medium">v{x.versionNumber}</span>
                  <span className="text-muted-foreground">{REASON[x.reason]}</span>
                  <Badge variant={FEAS[x.feasibility].variant}>{FEAS[x.feasibility].label}</Badge>
                  <span className="flex-1 text-xs text-muted-foreground">
                    {new Date(x.createdAt).toLocaleString()} · {x.doneCount}/{x.taskCount} done
                  </span>
                  {x.isActive ? (
                    <Badge variant="success">Active</Badge>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => activate(x.id)} disabled={!!pending}>
                      Activate
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

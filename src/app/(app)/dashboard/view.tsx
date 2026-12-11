"use client";

import Link from "next/link";
import { ArrowRight, CalendarDays, Clock, Target, TriangleAlert } from "lucide-react";
import { AiStatusBadge, useAiStatus } from "@/components/app/ai";
import { EmptyState, ErrorState, LoadingState, PageBody, PageHeader } from "@/components/app/page";
import { useUser } from "@/components/app/user-context";
import { MasteryBar } from "@/components/features/mastery";
import { TaskList } from "@/components/features/task-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AnalyticsOverviewDto } from "@/contracts/assessments";
import type { AgendaDto } from "@/contracts/planning";
import { useApi } from "@/hooks/use-api";

function Stat({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Clock;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="flex items-center gap-3">
        <Icon className="size-5 text-muted-foreground" aria-hidden />
        <div>
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-xl font-semibold tabular-nums">{value}</p>
          {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        </div>
      </CardContent>
    </Card>
  );
}

export function DashboardView() {
  const user = useUser();
  const overview = useApi<AnalyticsOverviewDto>("/api/analytics/overview");
  const agenda = useApi<AgendaDto>("/api/tasks?includeOverdue=true");
  const { data: ai } = useAiStatus();
  const o = overview.data;

  return (
    <PageBody>
      <PageHeader
        title={`Hello, ${user.displayName}`}
        description={o?.exam ? `Preparing for ${o.exam.name}.` : "Your exam preparation at a glance."}
        actions={<AiStatusBadge status={ai} />}
      />
      <ErrorState error={overview.error} onRetry={overview.reload} />
      {overview.loading ? <LoadingState /> : null}
      {o && !o.exam ? (
        <EmptyState
          title="No upcoming exam yet"
          description="Create an exam, add its syllabus and upload your material to get a day-by-day plan."
          action={
            <Button asChild>
              <Link href="/onboarding">Set up your first exam</Link>
            </Button>
          }
        />
      ) : null}
      {o?.exam ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              icon={CalendarDays}
              label="Days to exam"
              value={String(o.exam.daysRemaining)}
              hint={o.exam.targetDate}
            />
            <Stat
              icon={Target}
              label="Plan completed"
              value={`${o.tasks.completionPct}%`}
              hint={`${o.tasks.planDone} of ${o.tasks.planTotal} tasks`}
            />
            <Stat icon={Clock} label="Studied (7 days)" value={`${o.studyMinutes.last7Days} min`} />
            <Stat
              icon={TriangleAlert}
              label="Overdue tasks"
              value={String(o.tasks.overdue)}
              hint={o.tasks.overdue ? "Adapt the plan to catch up" : "On track"}
            />
          </div>
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="flex-row items-center justify-between">
                <div>
                  <CardTitle>Today</CardTitle>
                  <CardDescription>
                    {o.tasks.todayDone} of {o.tasks.today} planned tasks done
                  </CardDescription>
                </div>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/today">
                    Full agenda <ArrowRight aria-hidden />
                  </Link>
                </Button>
              </CardHeader>
              <CardContent>
                <ErrorState error={agenda.error} onRetry={agenda.reload} />
                {agenda.data?.tasks.length ? (
                  <TaskList
                    tasks={agenda.data.tasks.slice(0, 8)}
                    today={agenda.data.today}
                    showExam
                    onChanged={() => {
                      void agenda.reload();
                      void overview.reload();
                    }}
                  />
                ) : agenda.data ? (
                  <p className="text-sm text-muted-foreground">
                    Nothing planned for today.{" "}
                    <Link className="text-primary underline" href={`/exams/${o.exam.id}?tab=roadmap`}>
                      Open the roadmap
                    </Link>
                  </p>
                ) : null}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Mastery</CardTitle>
                <CardDescription>Average {Math.round(o.mastery.average * 100)}%</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {o.mastery.bySubject.map((s) => (
                  <div key={s.subjectId}>
                    <p className="mb-1 text-sm">{s.name}</p>
                    <MasteryBar value={s.average} label={s.name} />
                  </div>
                ))}
                {o.weakTopics.length ? (
                  <div className="mt-2">
                    <p className="mb-2 text-sm font-medium">Weak topics</p>
                    <div className="flex flex-wrap gap-1.5">
                      {o.weakTopics.map((t) => (
                        <Badge key={t.topicId} variant="warning">
                          {t.title} · {Math.round(t.mastery * 100)}%
                        </Badge>
                      ))}
                    </div>
                    <Button asChild size="sm" variant="outline" className="mt-3">
                      <Link href={`/assessments?examId=${o.exam.id}`}>Practise weak topics</Link>
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </PageBody>
  );
}

"use client";

import { useState } from "react";
import { EmptyState, ErrorState, LoadingState, PageBody, PageHeader } from "@/components/app/page";
import { ExamPicker } from "@/components/features/exam-picker";
import { MasteryBar } from "@/components/features/mastery";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { AnalyticsOverviewDto } from "@/contracts/assessments";
import { useApi } from "@/hooks/use-api";
import { withQuery } from "@/lib/api";

/** Accessible bar chart: each bar is labelled and the values are also listed in a table for screen readers. */
function BarChart({
  data,
  unit,
  max,
}: {
  data: Array<{ label: string; value: number }>;
  unit: string;
  max?: number;
}) {
  const top = Math.max(max ?? 0, ...data.map((d) => d.value), 1);
  return (
    <figure>
      <div className="flex h-40 items-end gap-1.5" aria-hidden>
        {data.map((d) => (
          <div key={d.label} className="flex flex-1 flex-col items-center gap-1">
            <span className="text-[10px] text-muted-foreground tabular-nums">{d.value || ""}</span>
            <div
              className="w-full rounded-t bg-chart-2"
              style={{ height: `${Math.max(2, (d.value / top) * 120)}px` }}
              title={`${d.label}: ${d.value} ${unit}`}
            />
            <span className="max-w-full truncate text-[10px] text-muted-foreground">{d.label}</span>
          </div>
        ))}
      </div>
      <table className="sr-only">
        <tbody>
          {data.map((d) => (
            <tr key={d.label}>
              <th>{d.label}</th>
              <td>
                {d.value} {unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export function AnalyticsView() {
  const [examId, setExamId] = useState("");
  const o = useApi<AnalyticsOverviewDto>(examId ? withQuery("/api/analytics/overview", { examId }) : null);
  const d = o.data;
  const weekday = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" });

  return (
    <PageBody>
      <PageHeader
        title="Analytics"
        description="Computed from your plan, sessions and assessments. No AI involved."
        actions={<ExamPicker value={examId} onChange={setExamId} />}
      />
      <ErrorState error={o.error} onRetry={o.reload} />
      {o.loading ? <LoadingState /> : null}
      {!examId ? <EmptyState title="No active exam" description="Create an exam to see analytics." /> : null}
      {d?.exam ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Study time, last 7 days</CardTitle>
              <CardDescription>{d.studyMinutes.last7Days} minutes in total</CardDescription>
            </CardHeader>
            <CardContent>
              <BarChart
                unit="minutes"
                data={d.studyMinutes.byDay.map((x) => ({ label: weekday(x.date), value: x.minutes }))}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Assessment scores</CardTitle>
              <CardDescription>
                {d.assessmentTrend.length
                  ? "Percentage per evaluated assessment, oldest first"
                  : "No evaluated assessments yet"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {d.assessmentTrend.length ? (
                <BarChart
                  unit="%"
                  max={100}
                  data={d.assessmentTrend
                    .slice(-12)
                    .map((a, i) => ({ label: `#${i + 1}`, value: Math.round(a.ratio * 100) }))}
                />
              ) : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Mastery by subject</CardTitle>
              <CardDescription>
                Average across leaf topics: {Math.round(d.mastery.average * 100)}%
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {d.mastery.bySubject.map((s) => (
                <div key={s.subjectId}>
                  <p className="mb-1 text-sm">
                    {s.name} <span className="text-muted-foreground">({s.topics} topics)</span>
                  </p>
                  <MasteryBar value={s.average} label={s.name} />
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Plan</CardTitle>
              <CardDescription>
                {d.tasks.planDone} of {d.tasks.planTotal} tasks done ({d.tasks.completionPct}%) ·{" "}
                {d.tasks.overdue} overdue · {d.exam.daysRemaining} days left
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="mb-2 text-sm font-medium">Weak topics</p>
              {d.weakTopics.length ? (
                <ul className="flex flex-col gap-2">
                  {d.weakTopics.map((t) => (
                    <li key={t.topicId}>
                      <p className="text-sm">{t.title}</p>
                      <MasteryBar value={t.mastery} label={t.title} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  None detected yet. Take an assessment to measure mastery.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}
    </PageBody>
  );
}

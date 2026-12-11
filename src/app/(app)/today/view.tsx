"use client";

import { useState } from "react";
import { EmptyState, ErrorState, LoadingState, PageBody, PageHeader } from "@/components/app/page";
import { TaskList } from "@/components/features/task-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { AgendaDto } from "@/contracts/planning";
import { useApi } from "@/hooks/use-api";
import { withQuery } from "@/lib/api";

function addDays(d: string, n: number) {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export function TodayView() {
  const [range, setRange] = useState<"today" | "week">("today");
  const today = useApi<AgendaDto>("/api/tasks?includeOverdue=true");
  const base = today.data?.today;
  const week = useApi<AgendaDto>(
    base && range === "week" ? withQuery("/api/tasks", { from: base, to: addDays(base, 6) }) : null,
  );
  const view = range === "today" ? today : week;
  const tasks = view.data?.tasks ?? [];
  const byDate = new Map<string, typeof tasks>();
  for (const t of tasks) byDate.set(t.scheduledDate, [...(byDate.get(t.scheduledDate) ?? []), t]);

  return (
    <PageBody>
      <PageHeader
        title="Agenda"
        description="Tasks from the active plan of each exam. Tick tasks off or start a timed study session."
        actions={
          <div role="group" aria-label="Range" className="flex gap-1">
            <Button
              size="sm"
              variant={range === "today" ? "default" : "outline"}
              onClick={() => setRange("today")}
              aria-pressed={range === "today"}
            >
              Today
            </Button>
            <Button
              size="sm"
              variant={range === "week" ? "default" : "outline"}
              onClick={() => setRange("week")}
              aria-pressed={range === "week"}
            >
              Next 7 days
            </Button>
          </div>
        }
      />
      <ErrorState error={view.error} onRetry={view.reload} />
      {view.loading ? <LoadingState /> : null}
      {view.data && !tasks.length ? (
        <EmptyState
          title="Nothing planned"
          description="Generate a roadmap from an exam page to fill your agenda."
        />
      ) : null}
      {[...byDate].map(([date, ts]) => (
        <Card key={date}>
          <CardHeader>
            <CardTitle>
              {date === base ? "Today" : date < (base ?? "") ? `${date} (overdue)` : date}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <TaskList tasks={ts} today={base} showExam onChanged={() => void view.reload()} />
          </CardContent>
        </Card>
      ))}
    </PageBody>
  );
}

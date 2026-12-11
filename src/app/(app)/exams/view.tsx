"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus } from "lucide-react";
import { EmptyState, ErrorState, LoadingState, PageBody, PageHeader } from "@/components/app/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import type { ExamDto } from "@/contracts/exams";
import { useApi } from "@/hooks/use-api";
import { withQuery } from "@/lib/api";

export function ExamsView() {
  const [status, setStatus] = useState("ACTIVE");
  const exams = useApi<ExamDto[]>(withQuery("/api/exams", { status }));
  return (
    <PageBody>
      <PageHeader
        title="Exams"
        description="Each exam has its own syllabus, material, roadmap and assessments."
        actions={
          <>
            <label htmlFor="status" className="sr-only">
              Status
            </label>
            <NativeSelect
              id="status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-36"
            >
              <option value="ACTIVE">Active</option>
              <option value="COMPLETED">Completed</option>
              <option value="ARCHIVED">Archived</option>
              <option value="">All</option>
            </NativeSelect>
            <Button asChild>
              <Link href="/onboarding">
                <Plus aria-hidden /> New exam
              </Link>
            </Button>
          </>
        }
      />
      <ErrorState error={exams.error} onRetry={exams.reload} />
      {exams.loading ? <LoadingState /> : null}
      {exams.data && !exams.data.length ? (
        <EmptyState
          title="No exams here"
          action={
            <Button asChild>
              <Link href="/onboarding">Create an exam</Link>
            </Button>
          }
        />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {exams.data?.map((e) => (
          <Link
            key={e.id}
            href={`/exams/${e.id}`}
            className="rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Card className="h-full transition-colors hover:bg-accent/40">
              <CardHeader>
                <CardTitle>{e.name}</CardTitle>
                <CardDescription>
                  {e.targetDate} ·{" "}
                  {e.status === "ACTIVE" ? `${e.daysRemaining} days left` : e.status.toLowerCase()}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-1.5">
                <Badge variant="outline">{e.counts.subjects} subjects</Badge>
                <Badge variant="outline">{e.counts.topics} topics</Badge>
                <Badge variant="outline">{e.counts.documents} documents</Badge>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </PageBody>
  );
}

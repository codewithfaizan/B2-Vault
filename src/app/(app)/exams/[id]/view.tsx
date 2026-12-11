"use client";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  ErrorState,
  FieldError,
  fieldError,
  LoadingState,
  PageBody,
  PageHeader,
  Spinner,
} from "@/components/app/page";
import { AssessmentsPanel } from "@/components/features/assessments-panel";
import { DocumentsPanel } from "@/components/features/documents-panel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { ExamDto } from "@/contracts/exams";
import { useApi } from "@/hooks/use-api";
import { api, ApiError, errorMessage } from "@/lib/api";
import { RoadmapTab } from "./roadmap-tab";
import { SyllabusTab } from "./syllabus-tab";

const TABS = ["overview", "syllabus", "roadmap", "documents", "assessments"] as const;

function OverviewTab({ exam, onSaved }: { exam: ExamDto; onSaved: (e: ExamDto) => void }) {
  const router = useRouter();
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    setSaved(null);
    try {
      const r = await api<{ exam: ExamDto; targetDateChanged: boolean }>(`/api/exams/${exam.id}`, {
        method: "PATCH",
        body: {
          expectedVersion: exam.version,
          name: String(f.get("name")),
          description: String(f.get("description") ?? ""),
          targetDate: String(f.get("targetDate")),
          status: String(f.get("status")),
        },
      });
      onSaved(r.exam);
      setSaved(
        r.targetDateChanged ? "Saved. The exam date changed, so your roadmap was re-planned." : "Saved.",
      );
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (
      !window.confirm(
        `Delete "${exam.name}" with its syllabus, roadmap and assessments? Documents are kept. This cannot be undone.`,
      )
    )
      return;
    try {
      await api(`/api/exams/${exam.id}`, { method: "DELETE" });
      router.replace("/exams");
    } catch (err) {
      setError(err);
    }
  }

  const conflict = error instanceof ApiError && error.code === "CONFLICT";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Exam details</CardTitle>
      </CardHeader>
      <CardContent>
        <form key={exam.version} onSubmit={save} className="flex max-w-xl flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="name">Name</Label>
            <Input id="name" name="name" defaultValue={exam.name} required maxLength={120} />
            <FieldError message={fieldError(error, "name")} />
          </div>
          <div className="flex flex-wrap gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="targetDate">Exam date</Label>
              <Input id="targetDate" name="targetDate" type="date" defaultValue={exam.targetDate} required />
              <FieldError message={fieldError(error, "targetDate")} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="status">Status</Label>
              <NativeSelect id="status" name="status" defaultValue={exam.status} className="w-40">
                <option value="ACTIVE">Active</option>
                <option value="COMPLETED">Completed</option>
                <option value="ARCHIVED">Archived</option>
              </NativeSelect>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="description">Notes</Label>
            <Textarea id="description" name="description" defaultValue={exam.description} maxLength={2000} />
          </div>
          {conflict ? (
            <Alert variant="warning">
              <AlertDescription>
                This exam was changed in another tab. Reload the page to get the latest version.
              </AlertDescription>
            </Alert>
          ) : error && !fieldError(error, "name") && !fieldError(error, "targetDate") ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(error)}</AlertDescription>
            </Alert>
          ) : null}
          {saved ? (
            <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
              {saved}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner /> : null} Save
            </Button>
            <Button type="button" variant="destructive" onClick={remove}>
              Delete exam
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function ExamView() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const exam = useApi<ExamDto>(`/api/exams/${id}`);
  const initial = TABS.find((t) => t === params.get("tab")) ?? "overview";
  const e = exam.data;

  return (
    <PageBody>
      <ErrorState error={exam.error} onRetry={exam.reload} />
      {exam.loading ? <LoadingState /> : null}
      {e ? (
        <>
          <PageHeader
            title={e.name}
            description={`${e.targetDate} · ${e.daysRemaining} days left`}
            actions={
              <Badge variant={e.status === "ACTIVE" ? "success" : "secondary"}>
                {e.status.toLowerCase()}
              </Badge>
            }
          />
          <Tabs
            defaultValue={initial}
            onValueChange={(v) => router.replace(`/exams/${id}?tab=${v}`, { scroll: false })}
          >
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="syllabus">Syllabus</TabsTrigger>
              <TabsTrigger value="roadmap">Roadmap</TabsTrigger>
              <TabsTrigger value="documents">Documents</TabsTrigger>
              <TabsTrigger value="assessments">Assessments</TabsTrigger>
            </TabsList>
            <TabsContent value="overview">
              <OverviewTab exam={e} onSaved={exam.setData} />
            </TabsContent>
            <TabsContent value="syllabus">
              <SyllabusTab examId={e.id} />
            </TabsContent>
            <TabsContent value="roadmap">
              <RoadmapTab examId={e.id} />
            </TabsContent>
            <TabsContent value="documents">
              <DocumentsPanel examId={e.id} />
            </TabsContent>
            <TabsContent value="assessments">
              <AssessmentsPanel examId={e.id} />
            </TabsContent>
          </Tabs>
        </>
      ) : null}
    </PageBody>
  );
}

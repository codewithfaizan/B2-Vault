"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, ChevronRight, Play, RotateCcw, Square } from "lucide-react";
import { AiStatusBadge, useAiConsent } from "@/components/app/ai";
import { EmptyState, ErrorState, LoadingState, PageBody, PageHeader, Spinner } from "@/components/app/page";
import { ExamPicker } from "@/components/features/exam-picker";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import type { AgentRunDto, AgentWorkflowDto } from "@/contracts/agent";
import type { JobDto, JobStatusValue } from "@/contracts/jobs";
import type { SyllabusDto } from "@/contracts/syllabus";
import { useApi } from "@/hooks/use-api";
import { api, errorMessage, withQuery } from "@/lib/api";

const STATUS_VARIANT: Record<
  JobStatusValue,
  "secondary" | "success" | "warning" | "destructive" | "outline"
> = {
  QUEUED: "outline",
  RUNNING: "secondary",
  SUCCEEDED: "success",
  FAILED: "destructive",
  CANCELLED: "warning",
};

const JOB_LABEL: Record<string, string> = {
  "document.process": "Process document",
};

const active = (j: JobDto) => j.status === "QUEUED" || j.status === "RUNNING";
const when = (s: string | null) => (s ? new Date(s).toLocaleString() : "—");

function outputNoteId(j: JobDto): string | null {
  const o = j.output as { noteId?: unknown } | null;
  return o && typeof o.noteId === "string" ? o.noteId : null;
}

function JobRow({ job, label, onChanged }: { job: JobDto; label: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const detail = useApi<JobDto>(open ? `/api/jobs/${job.id}` : null, {
    pollMs: open && active(job) ? 2000 : undefined,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { completedSteps, totalSteps } = job.progress;
  const noteId = outputNoteId(job);

  async function act(action: "cancel" | "retry") {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/jobs/${job.id}/${action}`, { method: "POST" });
      onChanged();
      void detail.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium"
        >
          {open ? (
            <ChevronDown className="size-4" aria-hidden />
          ) : (
            <ChevronRight className="size-4" aria-hidden />
          )}
          <span className="truncate">{label}</span>
        </button>
        <Badge variant={STATUS_VARIANT[job.status]}>
          {job.status === "RUNNING" ? <Spinner className="size-3" /> : null}
          {job.status.toLowerCase()}
        </Badge>
        <span className="text-xs text-muted-foreground">{when(job.createdAt)}</span>
        {noteId ? (
          <Button asChild size="sm" variant="outline">
            <Link href={`/notes/${noteId}`}>Open note</Link>
          </Button>
        ) : null}
        {active(job) && !job.cancelRequested ? (
          <Button size="sm" variant="outline" onClick={() => act("cancel")} disabled={busy}>
            <Square aria-hidden /> Cancel
          </Button>
        ) : null}
        {job.status === "FAILED" || job.status === "CANCELLED" ? (
          <Button size="sm" variant="outline" onClick={() => act("retry")} disabled={busy}>
            <RotateCcw aria-hidden /> Retry
          </Button>
        ) : null}
      </div>
      {totalSteps > 0 && active(job) ? (
        <Progress
          className="mt-2"
          value={(completedSteps / totalSteps) * 100}
          aria-label={`${completedSteps} of ${totalSteps} steps done`}
        />
      ) : null}
      {job.errorMessage ? <p className="mt-2 text-sm text-destructive">{job.errorMessage}</p> : null}
      {job.cancelRequested && active(job) ? (
        <p className="mt-2 text-sm text-muted-foreground">Cancelling after the current step…</p>
      ) : null}
      {error ? <p className="mt-2 text-sm text-destructive">{error}</p> : null}
      {open ? (
        <div className="mt-3 border-t pt-3">
          {detail.loading ? <LoadingState rows={1} /> : null}
          {detail.data?.steps?.length ? (
            <ol className="flex flex-col gap-1.5 text-sm">
              {detail.data.steps.map((s) => (
                <li key={`${s.sequence}-${s.attempt}`} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">{s.sequence + 1}.</span>
                  <span>{s.name.replace(/_/g, " ")}</span>
                  <Badge
                    variant={
                      s.status === "SUCCEEDED"
                        ? "success"
                        : s.status === "FAILED"
                          ? "destructive"
                          : "secondary"
                    }
                  >
                    {s.status.toLowerCase()}
                  </Badge>
                  {s.attempt > 1 ? (
                    <span className="text-xs text-muted-foreground">attempt {s.attempt}</span>
                  ) : null}
                  {s.errorMessage ? <span className="text-xs text-destructive">{s.errorMessage}</span> : null}
                </li>
              ))}
            </ol>
          ) : detail.data ? (
            <p className="text-sm text-muted-foreground">No steps have run yet.</p>
          ) : null}
          {detail.data ? (
            <p className="mt-2 text-xs text-muted-foreground">
              Attempts {detail.data.attempts}/{detail.data.maxAttempts} · started{" "}
              {when(detail.data.startedAt)} · finished {when(detail.data.finishedAt)}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function StartWorkflow({ workflows, onStarted }: { workflows: AgentWorkflowDto[]; onStarted: () => void }) {
  const { status, withConsent, dialog } = useAiConsent();
  const [name, setName] = useState<AgentWorkflowDto["name"]>("weekly_summary");
  const [examId, setExamId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [useAi, setUseAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const syllabus = useApi<SyllabusDto>(
    name === "topic_notes" && examId ? `/api/exams/${examId}/syllabus` : null,
  );
  const wf = workflows.find((w) => w.name === name);
  const topics =
    syllabus.data?.subjects.flatMap((s) => s.topics.map((t) => ({ ...t, subject: s.name }))) ?? [];
  const aiCapable = name !== "remediation";

  function start() {
    const run = async () => {
      setBusy(true);
      setError(null);
      setMessage(null);
      try {
        const body =
          name === "remediation"
            ? { workflow: name, examId }
            : name === "topic_notes"
              ? { workflow: name, examId, topicId, useAi }
              : { workflow: name, examId, useAi };
        const r = await api<AgentRunDto>("/api/agent/runs", { body });
        setMessage(
          r.status === "QUEUED" || r.status === "RUNNING"
            ? "Started. Progress appears below."
            : "This run already exists.",
        );
        onStarted();
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setBusy(false);
      }
    };
    if (useAi && aiCapable) withConsent(run);
    else void run();
  }

  return (
    <Card>
      {dialog}
      <CardHeader>
        <CardTitle>Run a workflow</CardTitle>
        <CardDescription>
          Workflows run in the background with a fixed set of tools. Every step is recorded below.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <div className="flex flex-wrap gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="wf">Workflow</Label>
              <NativeSelect
                id="wf"
                value={name}
                onChange={(e) => setName(e.target.value as AgentWorkflowDto["name"])}
              >
                {workflows.map((w) => (
                  <option key={w.name} value={w.name}>
                    {w.title}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="wf-exam">Exam</Label>
              <ExamPicker id="wf-exam" value={examId} onChange={(id) => (setExamId(id), setTopicId(""))} />
            </div>
            {name === "topic_notes" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="wf-topic">Topic</Label>
                <NativeSelect
                  id="wf-topic"
                  value={topicId}
                  onChange={(e) => setTopicId(e.target.value)}
                  disabled={!topics.length}
                >
                  <option value="">{topics.length ? "Choose a topic" : "No topics in this exam"}</option>
                  {topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.subject} — {t.title}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : null}
          </div>
          {wf ? (
            <div className="text-sm">
              <p>{wf.description}</p>
              <p className="mt-2 text-xs text-muted-foreground">
                Tools: {wf.tools.map((t) => `${t.name} (${t.permission})`).join(", ")}
              </p>
            </div>
          ) : null}
          {aiCapable ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={useAi}
                onChange={(e) => setUseAi(e.target.checked)}
                className="size-4"
              />
              Use AI for the write-up (falls back to a deterministic version if AI is unavailable)
              <AiStatusBadge status={status} />
            </label>
          ) : null}
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {message ? (
            <p className="text-sm text-muted-foreground" role="status">
              {message}
            </p>
          ) : null}
          <div>
            <Button type="submit" disabled={busy || !examId || (name === "topic_notes" && !topicId)}>
              {busy ? <Spinner /> : <Play aria-hidden />} Start
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function AgentView() {
  const workflows = useApi<AgentWorkflowDto[]>("/api/agent/workflows");
  const [statusFilter, setStatusFilter] = useState<JobStatusValue | "">("");
  // Poll only while something is queued or running.
  const [polling, setPolling] = useState(false);
  const runs = useApi<AgentRunDto[]>("/api/agent/runs?limit=30", { pollMs: polling ? 2500 : undefined });
  const jobsPath = withQuery("/api/jobs", { limit: 50, status: statusFilter || undefined });
  const jobs = useApi<JobDto[]>(jobsPath, { pollMs: polling ? 2500 : undefined });
  const nowActive = [...(runs.data ?? []), ...(jobs.data ?? [])].some(active);
  if (nowActive !== polling) setPolling(nowActive);
  const titleOf = new Map(workflows.data?.map((w) => [w.name, w.title]));
  const titleOfType = new Map(workflows.data?.map((w) => [w.type, w.title]));
  const runList = runs.data;

  const refresh = () => {
    void runs.reload();
    void jobs.reload();
  };

  return (
    <PageBody>
      <PageHeader
        title="Agent & jobs"
        description="Bounded assistant workflows and every background job, with their steps, retries and results."
      />
      <ErrorState error={workflows.error} onRetry={workflows.reload} />
      {workflows.data ? (
        <StartWorkflow workflows={workflows.data} onStarted={refresh} />
      ) : (
        <LoadingState rows={1} />
      )}

      <section aria-labelledby="runs-h" className="flex flex-col gap-3">
        <h2 id="runs-h" className="text-lg font-semibold">
          Workflow runs
        </h2>
        <ErrorState error={runs.error} onRetry={runs.reload} />
        {!runList ? <LoadingState rows={2} /> : null}
        {runList && !runList.length ? (
          <EmptyState title="No workflow runs yet" description="Start one above, e.g. a weekly summary." />
        ) : null}
        <ul className="flex flex-col gap-2">
          {runList?.map((r) => (
            <JobRow
              key={r.id}
              job={r}
              label={(r.workflow && titleOf.get(r.workflow)) ?? r.type}
              onChanged={refresh}
            />
          ))}
        </ul>
      </section>

      <section aria-labelledby="jobs-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="jobs-h" className="text-lg font-semibold">
            All background jobs
          </h2>
          <div className="flex items-center gap-2">
            <Label htmlFor="job-status">Status</Label>
            <NativeSelect
              id="job-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as JobStatusValue | "")}
            >
              <option value="">Any</option>
              {(["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED"] as const).map((s) => (
                <option key={s} value={s}>
                  {s.toLowerCase()}
                </option>
              ))}
            </NativeSelect>
            <Button size="sm" variant="outline" onClick={() => void jobs.reload()}>
              Refresh
            </Button>
          </div>
        </div>
        <ErrorState error={jobs.error} onRetry={jobs.reload} />
        {jobs.loading ? <LoadingState rows={2} /> : null}
        {jobs.data && !jobs.data.length ? <EmptyState title="No jobs" /> : null}
        <ul className="flex flex-col gap-2">
          {jobs.data?.map((j) => (
            <JobRow
              key={j.id}
              job={j}
              label={JOB_LABEL[j.type] ?? titleOfType.get(j.type) ?? j.type}
              onChanged={refresh}
            />
          ))}
        </ul>
      </section>
    </PageBody>
  );
}

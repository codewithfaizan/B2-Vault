"use client";

import { useState } from "react";
import { FileUp, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { AiUnavailableNotice, useAiConsent } from "@/components/app/ai";
import { EmptyState, ErrorState, LoadingState, Spinner } from "@/components/app/page";
import { MasteryBar } from "@/components/features/mastery";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { DocumentDto } from "@/contracts/documents";
import type { SyllabusImportResultDto, SyllabusPreviewDto } from "@/contracts/planning";
import type { SyllabusDto, TopicDto } from "@/contracts/syllabus";
import { useApi } from "@/hooks/use-api";
import { api, ApiError, errorMessage, withQuery } from "@/lib/api";

type Subject = SyllabusDto["subjects"][number];

function TopicDialog({
  topic,
  all,
  onClose,
  onSaved,
}: {
  topic: TopicDto;
  all: TopicDto[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [prereqs, setPrereqs] = useState<string[]>(topic.prerequisiteIds);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      await api(`/api/topics/${topic.id}`, {
        method: "PATCH",
        body: {
          title: String(f.get("title")),
          description: String(f.get("description") ?? ""),
          estimatedMinutes: Number(f.get("estimatedMinutes")),
          difficulty: Number(f.get("difficulty")),
          officialWeight: f.get("officialWeight") ? Number(f.get("officialWeight")) : null,
          mastery: Number(f.get("mastery")) / 100,
        },
      });
      await api(`/api/topics/${topic.id}/prerequisites`, {
        method: "PUT",
        body: { prerequisiteIds: prereqs },
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit topic</DialogTitle>
        </DialogHeader>
        <form onSubmit={save} className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="t-title">Title</Label>
            <Input id="t-title" name="title" defaultValue={topic.title} required maxLength={200} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="t-desc">Description</Label>
            <Textarea
              id="t-desc"
              name="description"
              defaultValue={topic.description}
              maxLength={4000}
              rows={2}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="t-min">Minutes</Label>
              <Input
                id="t-min"
                name="estimatedMinutes"
                type="number"
                min={5}
                max={10000}
                defaultValue={topic.estimatedMinutes}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="t-diff">Difficulty</Label>
              <NativeSelect id="t-diff" name="difficulty" defaultValue={topic.difficulty}>
                {[1, 2, 3, 4, 5].map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="t-weight">Weight %</Label>
              <Input
                id="t-weight"
                name="officialWeight"
                type="number"
                min={0}
                max={100}
                defaultValue={topic.officialWeight ?? ""}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="t-mastery">Mastery %</Label>
              <Input
                id="t-mastery"
                name="mastery"
                type="number"
                min={0}
                max={100}
                defaultValue={Math.round(topic.mastery * 100)}
              />
            </div>
          </div>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Must be learned first</legend>
            <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border p-2">
              {all
                .filter((t) => t.id !== topic.id)
                .map((t) => (
                  <label key={t.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={prereqs.includes(t.id)}
                      onChange={() =>
                        setPrereqs((p) => (p.includes(t.id) ? p.filter((x) => x !== t.id) : [...p, t.id]))
                      }
                    />
                    {t.title}
                  </label>
                ))}
            </div>
          </fieldset>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner /> : null} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ExtractPanel({ examId, onImported }: { examId: string; onImported: () => void }) {
  const docs = useApi<DocumentDto[]>(withQuery("/api/documents", { examId, status: "READY" }));
  const { withConsent, dialog } = useAiConsent();
  const [documentId, setDocumentId] = useState("");
  const [preview, setPreview] = useState<SyllabusPreviewDto | null>(null);
  const [pending, setPending] = useState<"deterministic" | "ai" | "import" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<SyllabusImportResultDto | null>(null);
  const doc = documentId || docs.data?.find((d) => d.kind === "SYLLABUS")?.id || docs.data?.[0]?.id || "";

  async function extract(method: "deterministic" | "ai") {
    setPending(method);
    setError(null);
    setDone(null);
    try {
      setPreview(
        await api<SyllabusPreviewDto>(`/api/exams/${examId}/syllabus/extract`, {
          body: { documentId: doc, method },
        }),
      );
    } catch (e) {
      setError(e);
    } finally {
      setPending(null);
    }
  }

  async function importDraft() {
    if (!preview) return;
    setPending("import");
    setError(null);
    try {
      const r = await api<SyllabusImportResultDto>(`/api/exams/${examId}/syllabus/import`, {
        body: { ...preview.draft, source: preview.method === "ai" ? "AI_SUGGESTED" : "EXTRACTED" },
      });
      setDone(r);
      setPreview(null);
      onImported();
    } catch (e) {
      setError(e);
    } finally {
      setPending(null);
    }
  }

  return (
    <Card>
      {dialog}
      <CardHeader>
        <CardTitle>Import from a document</CardTitle>
        <CardDescription>
          Extract subjects and topics from an uploaded syllabus. You review a preview first; nothing changes
          until you import.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {docs.data && !docs.data.length ? (
          <p className="text-sm text-muted-foreground">
            Upload your syllabus in the Documents tab first (it must finish processing).
          </p>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="extract-doc">Document</Label>
              <NativeSelect
                id="extract-doc"
                value={doc}
                onChange={(e) => setDocumentId(e.target.value)}
                className="w-72"
              >
                {docs.data?.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.kind.toLowerCase().replace("_", " ")})
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button variant="outline" onClick={() => extract("deterministic")} disabled={!doc || !!pending}>
              {pending === "deterministic" ? <Spinner /> : <FileUp aria-hidden />} Extract (no AI)
            </Button>
            <Button
              variant="outline"
              onClick={() => withConsent(() => void extract("ai"))}
              disabled={!doc || !!pending}
            >
              {pending === "ai" ? <Spinner /> : <Sparkles aria-hidden />} Extract with AI
            </Button>
          </div>
        )}
        <AiUnavailableNotice error={error} />
        {error && !(error instanceof ApiError && error.isAiUnavailable) ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(error)}</AlertDescription>
          </Alert>
        ) : null}
        {done ? (
          <Alert variant="success">
            <AlertDescription>
              Imported {done.subjectsCreated} subjects and {done.topicsCreated} topics
              {done.skippedDuplicates ? ` (${done.skippedDuplicates} already existed and were skipped)` : ""}.
            </AlertDescription>
          </Alert>
        ) : null}
        {preview ? (
          <div className="rounded-lg border p-3">
            <p className="mb-2 text-sm font-medium">
              Preview: {preview.stats.subjects} subjects, {preview.stats.topics} topics
              {preview.stats.existingMatches
                ? ` (${preview.stats.existingMatches} already in your syllabus)`
                : ""}
              {preview.method === "ai" ? " · suggested by AI — check before importing" : ""}
            </p>
            {preview.warnings.length ? (
              <ul className="mb-2 list-disc pl-5 text-xs text-amber-700 dark:text-amber-400">
                {preview.warnings.map((w) => (
                  <li key={w}>{w.replaceAll("_", " ")}</li>
                ))}
              </ul>
            ) : null}
            <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto text-sm">
              {preview.draft.subjects.map((s) => (
                <li key={s.name}>
                  <span className="font-medium">{s.name}</span>
                  {s.officialWeight !== null ? (
                    <span className="text-muted-foreground"> ({s.officialWeight}%)</span>
                  ) : null}
                  <ul className="ml-4 list-disc pl-4">
                    {s.topics.map((t) => (
                      <li key={t.title}>
                        {t.title}
                        {t.children.length ? (
                          <span className="text-muted-foreground">
                            {" "}
                            — {t.children.map((c) => c.title).join(", ")}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex gap-2">
              <Button onClick={importDraft} disabled={pending === "import" || !preview.stats.topics}>
                {pending === "import" ? <Spinner /> : null} Import into syllabus
              </Button>
              <Button variant="ghost" onClick={() => setPreview(null)}>
                Discard
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function TopicRows({
  topics,
  parentId,
  depth,
  onEdit,
  onDelete,
}: {
  topics: TopicDto[];
  parentId: string | null;
  depth: number;
  onEdit: (t: TopicDto) => void;
  onDelete: (t: TopicDto) => void;
}) {
  const rows = topics.filter((t) => t.parentId === parentId);
  if (!rows.length) return null;
  return (
    <ul className={depth ? "ml-5 border-l pl-3" : ""}>
      {rows.map((t) => (
        <li key={t.id}>
          <div className="flex flex-wrap items-center gap-2 py-1.5">
            <span className="min-w-40 flex-1 text-sm">{t.title}</span>
            {t.source !== "MANUAL" ? (
              <Badge variant="outline" title="Source">
                {t.source === "AI_SUGGESTED" ? "AI" : "Imported"}
              </Badge>
            ) : null}
            {t.prerequisiteIds.length ? (
              <Badge variant="secondary">{t.prerequisiteIds.length} prerequisite(s)</Badge>
            ) : null}
            <span className="text-xs text-muted-foreground">
              {t.estimatedMinutes} min · difficulty {t.difficulty}
            </span>
            <div className="w-36">
              <MasteryBar value={t.mastery} label={t.title} />
            </div>
            <Button size="icon-sm" variant="ghost" onClick={() => onEdit(t)} aria-label={`Edit ${t.title}`}>
              <Pencil aria-hidden />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => onDelete(t)}
              aria-label={`Delete ${t.title}`}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
          <TopicRows topics={topics} parentId={t.id} depth={depth + 1} onEdit={onEdit} onDelete={onDelete} />
        </li>
      ))}
    </ul>
  );
}

function SubjectCard({ s, all, reload }: { s: Subject; all: TopicDto[]; reload: () => void }) {
  const [editing, setEditing] = useState<TopicDto | null>(null);
  const [title, setTitle] = useState("");
  const [parentId, setParentId] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function addTopic(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setError(null);
    try {
      await api(`/api/subjects/${s.id}/topics`, { body: { title, parentId: parentId || null } });
      setTitle("");
      reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function del(target: { kind: "topic" | "subject"; id: string; name: string }) {
    const what =
      target.kind === "subject"
        ? `subject "${target.name}" and all its topics`
        : `topic "${target.name}" and its sub-topics`;
    if (!window.confirm(`Delete ${what}?`)) return;
    try {
      await api(`/api/${target.kind === "subject" ? "subjects" : "topics"}/${target.id}`, {
        method: "DELETE",
      });
      reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <div>
          <CardTitle>{s.name}</CardTitle>
          <CardDescription>
            {s.topics.length} topics{s.officialWeight !== null ? ` · ${s.officialWeight}% of the exam` : ""}
          </CardDescription>
        </div>
        <Button size="sm" variant="ghost" onClick={() => del({ kind: "subject", id: s.id, name: s.name })}>
          <Trash2 aria-hidden /> Delete subject
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <TopicRows
          topics={s.topics}
          parentId={null}
          depth={0}
          onEdit={setEditing}
          onDelete={(t) => del({ kind: "topic", id: t.id, name: t.title })}
        />
        <form onSubmit={addTopic} className="flex flex-wrap gap-2">
          <Label htmlFor={`new-topic-${s.id}`} className="sr-only">
            New topic in {s.name}
          </Label>
          <Input
            id={`new-topic-${s.id}`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Add a topic"
            maxLength={200}
            className="max-w-xs"
          />
          <NativeSelect
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            className="w-56"
            aria-label="Parent topic"
          >
            <option value="">Top level</option>
            {s.topics.map((t) => (
              <option key={t.id} value={t.id}>
                Under: {t.title}
              </option>
            ))}
          </NativeSelect>
          <Button type="submit" variant="outline" size="sm" className="h-9">
            <Plus aria-hidden /> Add
          </Button>
        </form>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </CardContent>
      {editing ? (
        <TopicDialog
          topic={editing}
          all={all}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      ) : null}
    </Card>
  );
}

export function SyllabusTab({ examId }: { examId: string }) {
  const syllabus = useApi<SyllabusDto>(`/api/exams/${examId}/syllabus`);
  const [name, setName] = useState("");
  const [weight, setWeight] = useState("");
  const [error, setError] = useState<string | null>(null);
  const all = syllabus.data?.subjects.flatMap((s) => s.topics) ?? [];

  async function addSubject(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    try {
      await api(`/api/exams/${examId}/subjects`, {
        body: { name, officialWeight: weight ? Number(weight) : null },
      });
      setName("");
      setWeight("");
      await syllabus.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ExtractPanel examId={examId} onImported={() => void syllabus.reload()} />
      <ErrorState error={syllabus.error} onRetry={syllabus.reload} />
      {syllabus.loading ? <LoadingState /> : null}
      {syllabus.data && !syllabus.data.subjects.length ? (
        <EmptyState
          title="No syllabus yet"
          description="Import it from a document above, or add subjects and topics by hand."
        />
      ) : null}
      {syllabus.data?.subjects.map((s) => (
        <SubjectCard key={s.id} s={s} all={all} reload={() => void syllabus.reload()} />
      ))}
      <Card>
        <CardHeader>
          <CardTitle>Add a subject</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={addSubject} className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="subject-name">Name</Label>
              <Input
                id="subject-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
                required
                className="w-64"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="subject-weight">Weight % (optional)</Label>
              <Input
                id="subject-weight"
                type="number"
                min={0}
                max={100}
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                className="w-28"
              />
            </div>
            <Button type="submit">
              <Plus aria-hidden /> Add subject
            </Button>
          </form>
          {error ? (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

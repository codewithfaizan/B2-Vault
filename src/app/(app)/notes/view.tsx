"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useRef, useState } from "react";
import { Download, FolderSync, NotebookPen, Upload } from "lucide-react";
import { EmptyState, ErrorState, LoadingState, PageBody, PageHeader, Spinner } from "@/components/app/page";
import { ExamPicker } from "@/components/features/exam-picker";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type {
  ImportResultDto,
  NoteDto,
  NoteSummaryDto,
  VaultStatusDto,
  VaultSyncResultDto,
} from "@/contracts/notes";
import { useApi } from "@/hooks/use-api";
import { api, errorMessage, withQuery } from "@/lib/api";

const SOURCE_LABEL: Record<NoteSummaryDto["source"], string> = {
  MANUAL: "written by you",
  GENERATED: "generated",
  IMPORTED: "imported",
};

function ImportCard({ onDone }: { onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [examId, setExamId] = useState("");
  const [asDocuments, setAsDocuments] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResultDto | null>(null);

  async function submit(files: FileList | null) {
    if (!files?.length) return;
    const form = new FormData();
    for (const f of Array.from(files)) form.append("files", f, f.webkitRelativePath || f.name);
    if (examId) form.set("examId", examId);
    form.set("asDocuments", String(asDocuments));
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api<ImportResultDto>("/api/import/markdown", { form }));
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const notable =
    result?.files.filter((f) => f.status === "skipped" || f.status === "conflict" || f.message) ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Import Markdown</CardTitle>
        <CardDescription>
          Markdown files or a zipped Obsidian vault. Front matter and [[wikilinks]] are kept; importing the
          same files again changes nothing.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="import-exam">Attach to exam</Label>
            <ExamPicker id="import-exam" value={examId} onChange={setExamId} allowAll />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={asDocuments}
              onChange={(e) => setAsDocuments(e.target.checked)}
            />
            Also index for search and “Ask your notes”
          </label>
        </div>
        <div>
          <input
            ref={input}
            id="import-files"
            type="file"
            multiple
            accept=".md,.markdown,.zip,text/markdown,application/zip"
            className="sr-only"
            onChange={(e) => void submit(e.target.files)}
          />
          <Button asChild variant="outline" disabled={busy}>
            <label htmlFor="import-files" className="cursor-pointer">
              {busy ? <Spinner /> : <Upload aria-hidden />} Choose files…
            </label>
          </Button>
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {result ? (
          <div role="status" className="text-sm">
            <p>
              {result.created} created · {result.updated} updated · {result.skipped} skipped
            </p>
            {notable.length ? (
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
                {notable.slice(0, 20).map((f) => (
                  <li key={f.path}>
                    <span className="font-mono text-xs">{f.path}</span>: {f.message ?? f.status}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ExportCard() {
  const status = useApi<VaultStatusDto>("/api/export/obsidian/sync");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VaultSyncResultDto | null>(null);

  async function sync(resolutions: Array<{ path: string; action: "overwrite" | "import" }> = []) {
    setBusy(true);
    setError(null);
    try {
      setResult(await api<VaultSyncResultDto>("/api/export/obsidian/sync", { body: { resolutions } }));
      await status.reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Export to Obsidian</CardTitle>
        <CardDescription>
          Notes, exam pages and roadmaps as Markdown with YAML front matter and wikilinks.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href="/api/export/obsidian" download>
              <Download aria-hidden /> Download .zip
            </a>
          </Button>
          {status.data?.configured ? (
            <Button onClick={() => void sync()} disabled={busy}>
              {busy ? <Spinner /> : <FolderSync aria-hidden />} Sync to vault
            </Button>
          ) : null}
        </div>
        {status.data ? (
          <p className="text-sm text-muted-foreground">
            {status.data.configured
              ? `Vault folder: ${status.data.folder} · ${status.data.trackedFiles} files tracked${status.data.lastSyncedAt ? ` · last written ${new Date(status.data.lastSyncedAt).toLocaleString()}` : ""}`
              : "Direct vault sync is available on local installs: set OBSIDIAN_VAULT_PATH in .env.local. Until then, download the zip and unpack it into your vault."}
          </p>
        ) : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {result ? (
          <div role="status" className="flex flex-col gap-2 text-sm">
            <p>
              {result.written.length} written · {result.unchanged.length} unchanged
              {result.imported.length ? ` · ${result.imported.length} imported from the vault` : ""}
            </p>
            {result.conflicts.length ? (
              <Alert variant="warning">
                <AlertTitle>
                  {result.conflicts.length} file(s) were changed in the vault and left untouched
                </AlertTitle>
                <AlertDescription>
                  <ul className="mt-2 flex flex-col gap-2">
                    {result.conflicts.map((c) => (
                      <li key={c.path} className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs">{c.path}</span>
                        <span className="text-xs">
                          {c.reason === "modified_in_vault"
                            ? "edited in Obsidian"
                            : c.reason === "symlink"
                              ? "is a link or folder"
                              : "not created by this app"}
                        </span>
                        {c.importable ? (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void sync([{ path: c.path, action: "import" }])}
                          >
                            Keep vault version
                          </Button>
                        ) : null}
                        {c.reason !== "symlink" ? (
                          <Button
                            size="xs"
                            variant="destructive"
                            disabled={busy}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Overwrite ${c.path} in the vault? The vault's edits will be lost.`,
                                )
                              )
                                void sync([{ path: c.path, action: "overwrite" }]);
                            }}
                          >
                            Overwrite
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function NotesView() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const query = useDeferredValue(q);
  const [examId, setExamId] = useState("");
  const [source, setSource] = useState<NoteSummaryDto["source"] | "">("");
  const notes = useApi<NoteSummaryDto[]>(
    withQuery("/api/notes", { q: query.trim() || undefined, examId, source }),
  );
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setCreating(true);
    setError(null);
    try {
      const n = await api<NoteDto>("/api/notes", {
        body: { title: "Untitled note", body: "", examId: examId || null },
      });
      router.push(`/notes/${n.id}`);
    } catch (e) {
      setError(errorMessage(e));
      setCreating(false);
    }
  }

  return (
    <PageBody>
      <PageHeader
        title="Notes"
        description="Your own notes, assistant-generated notes and imports — versioned, and exchangeable with Obsidian."
        actions={
          <Button onClick={create} disabled={creating}>
            {creating ? <Spinner /> : <NotebookPen aria-hidden />} New note
          </Button>
        }
      />
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex min-w-60 flex-1 flex-col gap-1.5">
          <Label htmlFor="note-q">Search</Label>
          <Input
            id="note-q"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Title or text"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="note-exam">Exam</Label>
          <ExamPicker id="note-exam" value={examId} onChange={setExamId} allowAll />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="note-source">Source</Label>
          <NativeSelect
            id="note-source"
            value={source}
            onChange={(e) => setSource(e.target.value as typeof source)}
          >
            <option value="">Any</option>
            <option value="MANUAL">Written by you</option>
            <option value="GENERATED">Generated</option>
            <option value="IMPORTED">Imported</option>
          </NativeSelect>
        </div>
      </div>
      <ErrorState error={notes.error} onRetry={notes.reload} />
      {notes.loading ? <LoadingState /> : null}
      {notes.data && !notes.data.length ? (
        <EmptyState
          title={q || examId || source ? "No matching notes" : "No notes yet"}
          description="Write a note, import Markdown, or run the “Topic notes” workflow from Agent & jobs."
        />
      ) : null}
      <ul className="grid gap-3 sm:grid-cols-2">
        {notes.data?.map((n) => (
          <li key={n.id}>
            <Link
              href={`/notes/${n.id}`}
              className="block h-full rounded-xl border p-4 transition-colors hover:bg-accent/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">{n.title}</p>
                <Badge variant="outline">{SOURCE_LABEL[n.source]}</Badge>
              </div>
              {n.excerpt ? (
                <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{n.excerpt}</p>
              ) : null}
              <p className="mt-2 text-xs text-muted-foreground">
                v{n.version} · updated {new Date(n.updatedAt).toLocaleString()}
              </p>
            </Link>
          </li>
        ))}
      </ul>
      <div className="grid gap-6 lg:grid-cols-2">
        <ImportCard onDone={() => void notes.reload()} />
        <ExportCard />
      </div>
    </PageBody>
  );
}

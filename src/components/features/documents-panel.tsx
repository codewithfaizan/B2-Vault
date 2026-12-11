"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { FileText, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { EmptyState, ErrorState, LoadingState, Spinner } from "@/components/app/page";
import { Snippet } from "@/components/app/snippet";
import { ExamPicker } from "@/components/features/exam-picker";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { DocumentDto, SearchResultDto } from "@/contracts/documents";
import { useApi } from "@/hooks/use-api";
import { api, ApiError, errorMessage, withQuery } from "@/lib/api";

const KINDS = [
  ["SYLLABUS", "Syllabus"],
  ["TEXTBOOK", "Textbook"],
  ["PAST_PAPER", "Past paper"],
  ["NOTES", "Notes"],
  ["OTHER", "Other"],
] as const;

const STATUS: Record<
  DocumentDto["status"],
  { label: string; variant: "success" | "warning" | "destructive" | "secondary" }
> = {
  QUEUED: { label: "Queued", variant: "secondary" },
  PROCESSING: { label: "Processing", variant: "secondary" },
  READY: { label: "Ready", variant: "success" },
  FAILED: { label: "Failed", variant: "destructive" },
  NEEDS_OCR: { label: "Scanned — needs OCR", variant: "warning" },
  ENCRYPTED: { label: "Password protected", variant: "warning" },
  UNSUPPORTED: { label: "Unsupported", variant: "destructive" },
};

function size(n: number) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function DocumentsPanel({ examId }: { examId?: string }) {
  const [uploadExam, setUploadExam] = useState(examId ?? "");
  const docs = useApi<DocumentDto[]>(withQuery("/api/documents", { examId }));
  const busy = docs.data?.some((d) => d.status === "QUEUED" || d.status === "PROCESSING");
  const poll = useApi<DocumentDto[]>(busy ? withQuery("/api/documents", { examId }) : null, { pollMs: 2500 });
  const list = (busy ? poll.data : undefined) ?? docs.data;
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResultDto[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  async function upload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) return setUploadError(new Error("Choose a file first"));
    if (uploadExam) f.set("examId", uploadExam);
    else f.delete("examId");
    setUploading(true);
    setUploadError(null);
    try {
      await api<DocumentDto>("/api/documents", { form: f });
      form.reset();
      await docs.reload();
    } catch (err) {
      setUploadError(err);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function act(d: DocumentDto, action: "reprocess" | "delete") {
    if (
      action === "delete" &&
      !window.confirm(`Delete "${d.title}" and its search index? This cannot be undone.`)
    )
      return;
    try {
      if (action === "delete") await api(`/api/documents/${d.id}`, { method: "DELETE" });
      else await api(`/api/documents/${d.id}/reprocess`, { method: "POST" });
      await docs.reload();
    } catch (err) {
      setUploadError(err);
    }
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    setSearchError(null);
    try {
      setResults(await api<SearchResultDto[]>(withQuery("/api/search", { q, examId, limit: 20 })));
    } catch (err) {
      setSearchError(errorMessage(err));
    }
  }

  const dupId =
    uploadError instanceof ApiError && uploadError.code === "DUPLICATE"
      ? (uploadError.details as { documentId?: string } | undefined)?.documentId
      : undefined;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Upload material</CardTitle>
          <CardDescription>
            PDF, Markdown or plain text, up to the configured size limit. Files are processed in the
            background and stay in this app; nothing is sent to AI.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={upload} className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-60 flex-1 flex-col gap-2">
              <Label htmlFor="file">File</Label>
              <Input
                ref={fileRef}
                id="file"
                name="file"
                type="file"
                accept=".pdf,.md,.markdown,.txt,application/pdf,text/markdown,text/plain"
                required
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="kind">Type</Label>
              <NativeSelect id="kind" name="kind" defaultValue="NOTES" className="w-36">
                {KINDS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {!examId ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="upload-exam">Exam</Label>
                <ExamPicker id="upload-exam" value={uploadExam} onChange={setUploadExam} allowAll />
              </div>
            ) : null}
            <Button type="submit" disabled={uploading}>
              {uploading ? <Spinner /> : <Upload aria-hidden />} Upload
            </Button>
          </form>
          {uploadError ? (
            <Alert variant="destructive" className="mt-3">
              <AlertDescription>
                {errorMessage(uploadError)}{" "}
                {dupId ? (
                  <Link className="underline" href={`/documents/${dupId}`}>
                    Open it
                  </Link>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Search your material</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form onSubmit={search} role="search" className="flex gap-2">
            <Label htmlFor="q" className="sr-only">
              Search
            </Label>
            <Input
              id="q"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search words or phrases"
              maxLength={300}
            />
            <Button type="submit" variant="outline">
              <Search aria-hidden /> Search
            </Button>
          </form>
          {searchError ? <p className="text-sm text-destructive">{searchError}</p> : null}
          {results ? (
            results.length ? (
              <ul className="flex flex-col gap-2" aria-label="Search results">
                {results.map((r) => (
                  <li key={r.chunkId} className="rounded-lg border p-3 text-sm">
                    <Link
                      href={`/documents/${r.documentId}?chunk=${r.chunkId}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {r.documentTitle}
                    </Link>
                    <span className="text-muted-foreground">
                      {[r.headingPath, r.pageStart !== null ? `p. ${r.pageStart}` : null]
                        .filter(Boolean)
                        .map((x) => ` · ${x}`)}
                    </span>
                    <p className="mt-1 text-muted-foreground">
                      <Snippet text={r.snippet} />
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No matches.</p>
            )
          ) : null}
        </CardContent>
      </Card>

      <section aria-labelledby="doc-list" className="flex flex-col gap-3">
        <h2 id="doc-list" className="text-lg font-semibold">
          Documents
        </h2>
        <ErrorState error={docs.error} onRetry={docs.reload} />
        {docs.loading ? <LoadingState /> : null}
        {list && !list.length ? (
          <EmptyState
            title="No documents yet"
            description="Upload a syllabus, notes or a textbook to get started."
          />
        ) : null}
        {list?.length ? (
          <ul className="flex flex-col divide-y rounded-lg border">
            {list.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-3">
                <FileText className="size-4 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <Link href={`/documents/${d.id}`} className="font-medium hover:underline">
                    {d.title}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {KINDS.find((k) => k[0] === d.kind)?.[1]} · {size(d.sizeBytes)}
                    {d.pageCount ? ` · ${d.pageCount} pages` : ""}
                    {d.status === "READY" ? ` · ${d.chunkCount} passages` : ""}
                  </p>
                  {d.errorMessage ? <p className="text-xs text-destructive">{d.errorMessage}</p> : null}
                </div>
                <Badge variant={STATUS[d.status].variant}>
                  {d.status === "PROCESSING" || d.status === "QUEUED" ? <Spinner className="size-3" /> : null}
                  {STATUS[d.status].label}
                </Badge>
                {d.outdated ? <Badge variant="warning">Processed with an older parser</Badge> : null}
                <div className="flex gap-1">
                  {d.status !== "QUEUED" && d.status !== "PROCESSING" ? (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => act(d, "reprocess")}
                      aria-label={`Reprocess ${d.title}`}
                      title="Reprocess"
                    >
                      <RefreshCw aria-hidden />
                    </Button>
                  ) : null}
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => act(d, "delete")}
                    aria-label={`Delete ${d.title}`}
                    title="Delete"
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

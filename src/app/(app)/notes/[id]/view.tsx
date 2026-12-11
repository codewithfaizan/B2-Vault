"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, History, Save, Trash2 } from "lucide-react";
import { Markdown } from "@/components/app/markdown";
import { ErrorState, LoadingState, PageBody, Spinner } from "@/components/app/page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { NoteDto, NoteVersionDto } from "@/contracts/notes";
import { useApi } from "@/hooks/use-api";
import { api, ApiError, errorMessage } from "@/lib/api";

function tagsOf(n: NoteDto): string {
  const t = n.frontmatter.tags;
  return Array.isArray(t) ? t.join(", ") : typeof t === "string" ? t : "";
}

export function NoteView() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const note = useApi<NoteDto>(`/api/notes/${id}`);
  const [showHistory, setShowHistory] = useState(false);
  const versions = useApi<NoteVersionDto[]>(showHistory ? `/api/notes/${id}/versions` : null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [tags, setTags] = useState("");
  const [loadedVersion, setLoadedVersion] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  const n = note.data;
  // Load the server copy into the editor once per version (state adjusted during render).
  if (n && n.version !== loadedVersion) {
    setTitle(n.title);
    setBody(n.body);
    setTags(tagsOf(n));
    setLoadedVersion(n.version);
  }

  const dirty = !!n && (title !== n.title || body !== n.body || tags !== tagsOf(n));

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function save() {
    if (!n) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    const tagList = tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const frontmatter = { ...n.frontmatter } as Record<string, unknown>;
    if (tagList.length) frontmatter.tags = tagList;
    else delete frontmatter.tags;
    try {
      const updated = await api<NoteDto>(`/api/notes/${id}`, {
        method: "PATCH",
        body: { title, body, frontmatter, expectedVersion: n.version },
      });
      note.setData(updated);
      setLoadedVersion(updated.version);
      setSaved(true);
      if (showHistory) void versions.reload();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  }

  async function restore(version: number) {
    if (!n || !window.confirm(`Restore version ${version}? Your current text is kept in the history.`))
      return;
    try {
      const r = await api<NoteDto>(`/api/notes/${id}/restore`, {
        body: { version, expectedVersion: n.version },
      });
      note.setData(r);
      void versions.reload();
    } catch (e) {
      setError(e);
    }
  }

  async function remove() {
    if (!window.confirm("Delete this note and its history? This cannot be undone.")) return;
    try {
      await api(`/api/notes/${id}`, { method: "DELETE" });
      router.push("/notes");
    } catch (e) {
      setError(e);
    }
  }

  async function reloadServerCopy() {
    setError(null);
    setLoadedVersion(null);
    await note.reload();
  }

  const conflict = error instanceof ApiError && error.code === "CONFLICT";

  return (
    <PageBody className="max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link href="/notes">
            <ArrowLeft aria-hidden /> All notes
          </Link>
        </Button>
        {n ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">v{n.version}</Badge>
            <Badge variant="outline">{n.source.toLowerCase()}</Badge>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowHistory((s) => !s)}
              aria-expanded={showHistory}
            >
              <History aria-hidden /> History
            </Button>
            <Button size="sm" variant="destructive" onClick={remove}>
              <Trash2 aria-hidden /> Delete
            </Button>
          </div>
        ) : null}
      </div>
      <ErrorState error={note.error} onRetry={note.reload} />
      {note.loading ? <LoadingState /> : null}
      {n ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="note-title">Title</Label>
            <Input
              id="note-title"
              value={title}
              maxLength={200}
              required
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="note-tags">Tags (comma separated)</Label>
            <Input id="note-tags" value={tags} onChange={(e) => setTags(e.target.value)} />
          </div>
          <Tabs defaultValue="write">
            <TabsList>
              <TabsTrigger value="write">Write</TabsTrigger>
              <TabsTrigger value="preview">Preview</TabsTrigger>
            </TabsList>
            <TabsContent value="write">
              <Label htmlFor="note-body" className="sr-only">
                Body (Markdown)
              </Label>
              <Textarea
                id="note-body"
                value={body}
                rows={18}
                maxLength={200_000}
                className="font-mono text-sm"
                onChange={(e) => setBody(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "s") {
                    e.preventDefault();
                    void save();
                  }
                }}
              />
            </TabsContent>
            <TabsContent value="preview" className="min-h-40 rounded-lg border p-4">
              {body.trim() ? (
                <Markdown>{body}</Markdown>
              ) : (
                <p className="text-sm text-muted-foreground">Nothing to preview.</p>
              )}
            </TabsContent>
          </Tabs>
          {conflict ? (
            <Alert variant="warning">
              <AlertTitle>This note was changed elsewhere</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center gap-2">
                Copy your text if you need it, then load the latest version.
                <Button size="sm" variant="outline" type="button" onClick={reloadServerCopy}>
                  Load latest
                </Button>
              </AlertDescription>
            </Alert>
          ) : error ? (
            <p className="text-sm text-destructive">{errorMessage(error)}</p>
          ) : null}
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={!dirty || saving}>
              {saving ? <Spinner /> : <Save aria-hidden />} Save
            </Button>
            <span className="text-xs text-muted-foreground" role="status">
              {dirty ? "Unsaved changes · Ctrl+S to save" : saved ? "Saved" : ""}
            </span>
          </div>
        </form>
      ) : null}
      {showHistory ? (
        <Card>
          <CardHeader>
            <CardTitle>Version history</CardTitle>
          </CardHeader>
          <CardContent>
            <ErrorState error={versions.error} onRetry={versions.reload} />
            {versions.loading ? <LoadingState rows={2} /> : null}
            <ol className="flex flex-col gap-2">
              {versions.data?.map((v) => (
                <li key={v.version} className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="font-medium">v{v.version}</span>
                  <span className="text-muted-foreground">{new Date(v.createdAt).toLocaleString()}</span>
                  <span className="min-w-0 flex-1 truncate">{v.title}</span>
                  {v.version !== n?.version ? (
                    <Button size="sm" variant="outline" onClick={() => restore(v.version)}>
                      Restore
                    </Button>
                  ) : (
                    <Badge>current</Badge>
                  )}
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      ) : null}
    </PageBody>
  );
}

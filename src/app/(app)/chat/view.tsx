"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MessageSquarePlus, Pencil, Send, Trash2 } from "lucide-react";
import { AiStatusBadge, useAiConsent } from "@/components/app/ai";
import { Citations } from "@/components/app/citations";
import { Markdown } from "@/components/app/markdown";
import { EmptyState, ErrorState, LoadingState, PageBody, PageHeader, Spinner } from "@/components/app/page";
import { ExamPicker } from "@/components/features/exam-picker";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  ChatMessageDto,
  ChatThreadDetailDto,
  ChatThreadDto,
  PostMessageResultDto,
} from "@/contracts/chat";
import { useApi } from "@/hooks/use-api";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";

const GROUNDING: Record<
  NonNullable<ChatMessageDto["grounding"]>,
  { label: string; variant: "success" | "warning" }
> = {
  grounded: { label: "Grounded in your documents", variant: "success" },
  insufficient_context: { label: "Not enough in your documents", variant: "warning" },
  unavailable: { label: "AI unavailable — relevant passages shown", variant: "warning" },
};

function Message({ m }: { m: ChatMessageDto }) {
  const mine = m.role === "USER";
  return (
    <li className={cn("flex", mine ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-xl px-4 py-3",
          mine ? "bg-primary text-primary-foreground" : "border bg-card",
        )}
      >
        <span className="sr-only">{mine ? "You said:" : "Assistant:"}</span>
        {mine ? (
          <p className="text-sm whitespace-pre-wrap">{m.content}</p>
        ) : (
          <>
            {m.grounding ? (
              <Badge variant={GROUNDING[m.grounding].variant} className="mb-2">
                {GROUNDING[m.grounding].label}
              </Badge>
            ) : null}
            <Markdown>{m.content}</Markdown>
            <Citations citations={m.citations} />
          </>
        )}
      </div>
    </li>
  );
}

export function ChatView() {
  const router = useRouter();
  const pathname = usePathname();
  const threadId = useSearchParams().get("thread");
  const threads = useApi<ChatThreadDto[]>("/api/chat/threads");
  const thread = useApi<ChatThreadDetailDto>(threadId ? `/api/chat/threads/${threadId}` : null);
  const { status, withConsent, dialog } = useAiConsent();
  const [examId, setExamId] = useState("");
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const select = (id: string | null) => router.replace(id ? `${pathname}?thread=${id}` : pathname);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [thread.data?.messages.length, pending]);

  async function newThread() {
    setError(null);
    try {
      const t = await api<ChatThreadDto>("/api/chat/threads", { body: { examId: examId || null } });
      await threads.reload();
      select(t.id);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  function send() {
    const content = draft.trim();
    if (!content || pending) return;
    withConsent(async () => {
      setError(null);
      setPending(content);
      try {
        let id = threadId;
        const isNew = !id;
        if (!id) {
          const t = await api<ChatThreadDto>("/api/chat/threads", {
            body: { examId: examId || null, title: content.slice(0, 80) },
          });
          id = t.id;
        }
        const r = await api<PostMessageResultDto>(`/api/chat/threads/${id}/messages`, { body: { content } });
        setDraft("");
        // A new thread is opened only after its first exchange is stored, so it loads complete.
        if (isNew) select(id);
        else if (thread.data && thread.data.id === id)
          thread.setData({
            ...thread.data,
            messages: [...thread.data.messages, r.userMessage, r.assistantMessage],
          });
        else await thread.reload();
        void threads.reload();
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setPending(null);
      }
    });
  }

  async function rename(id: string, title: string) {
    try {
      await api(`/api/chat/threads/${id}`, { method: "PATCH", body: { title } });
      setRenaming(null);
      await Promise.all([threads.reload(), id === threadId ? thread.reload() : null]);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function remove(id: string) {
    if (!window.confirm("Delete this conversation? This cannot be undone.")) return;
    try {
      await api(`/api/chat/threads/${id}`, { method: "DELETE" });
      if (id === threadId) select(null);
      await threads.reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <PageBody>
      <PageHeader
        title="Ask your notes"
        description="Answers come only from your uploaded documents, with sources you can open and check."
        actions={<AiStatusBadge status={status} />}
      />
      {dialog}
      <div className="grid gap-6 md:grid-cols-[16rem_1fr]">
        <aside aria-label="Conversations" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="chat-exam">Search within</Label>
            <ExamPicker id="chat-exam" value={examId} onChange={setExamId} allowAll />
          </div>
          <Button variant="outline" onClick={newThread}>
            <MessageSquarePlus aria-hidden /> New conversation
          </Button>
          <ErrorState error={threads.error} onRetry={threads.reload} />
          {threads.loading ? <LoadingState rows={2} /> : null}
          <ul className="flex flex-col gap-1">
            {threads.data?.map((t) => (
              <li key={t.id} className="group flex items-center gap-1">
                {renaming === t.id ? (
                  <form
                    className="flex flex-1 gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const v = new FormData(e.currentTarget).get("title");
                      if (typeof v === "string" && v.trim()) void rename(t.id, v.trim());
                    }}
                  >
                    <Input name="title" defaultValue={t.title} aria-label="Conversation title" autoFocus />
                    <Button size="sm" type="submit">
                      Save
                    </Button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => select(t.id)}
                      aria-current={t.id === threadId ? "true" : undefined}
                      className={cn(
                        "min-w-0 flex-1 truncate rounded-lg px-2.5 py-1.5 text-left text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                        t.id === threadId ? "bg-accent font-medium" : "hover:bg-accent/60",
                      )}
                    >
                      {t.title}
                      <span className="block text-xs text-muted-foreground">{t.messageCount} messages</span>
                    </button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`Rename ${t.title}`}
                      onClick={() => setRenaming(t.id)}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`Delete ${t.title}`}
                      onClick={() => remove(t.id)}
                    >
                      <Trash2 />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </aside>

        <section aria-label="Conversation" className="flex min-w-0 flex-col gap-4">
          <ErrorState error={thread.error} onRetry={thread.reload} />
          {threadId && thread.loading ? <LoadingState /> : null}
          {!threadId || (thread.data && !thread.data.messages.length && !pending) ? (
            <EmptyState
              title="Ask a question about your material"
              description="For example: “What limits the efficiency of a heat engine?” Only your documents are searched; if they don't cover it, the assistant says so."
            />
          ) : null}
          <ol className="flex flex-col gap-3" aria-live="polite">
            {thread.data?.messages.map((m) => (
              <Message key={m.id} m={m} />
            ))}
            {pending ? (
              <>
                <Message
                  m={{
                    id: "pending",
                    role: "USER",
                    content: pending,
                    status: "COMPLETE",
                    citations: [],
                    grounding: null,
                    errorCode: null,
                    createdAt: "",
                  }}
                />
                <li className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner /> Searching your documents…
                </li>
              </>
            ) : null}
          </ol>
          <div ref={endRef} />
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <Card>
            <CardContent>
              <form
                className="flex flex-col gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  send();
                }}
              >
                <Label htmlFor="chat-input" className="sr-only">
                  Your question
                </Label>
                <Textarea
                  id="chat-input"
                  value={draft}
                  maxLength={1000}
                  rows={3}
                  placeholder="Ask about your notes…"
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">
                    Enter to send · Shift+Enter for a new line
                  </span>
                  <Button type="submit" disabled={!draft.trim() || !!pending}>
                    {pending ? <Spinner /> : <Send aria-hidden />} Send
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </section>
      </div>
    </PageBody>
  );
}

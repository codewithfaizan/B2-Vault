"use client";

import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { ErrorState, LoadingState, PageBody, PageHeader } from "@/components/app/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ChunkDto, DocumentDto } from "@/contracts/documents";
import { useApi } from "@/hooks/use-api";
import { withQuery } from "@/lib/api";
import { cn } from "@/lib/utils";

const PAGE = 20;

export function DocumentView() {
  const { id } = useParams<{ id: string }>();
  const target = useSearchParams().get("chunk");
  const doc = useApi<DocumentDto>(`/api/documents/${id}`);
  const [offset, setOffset] = useState<number | null>(null);
  const chunks = useApi<{ total: number; chunks: ChunkDto[] }>(
    withQuery(
      `/api/documents/${id}/chunks`,
      offset === null && target ? { around: target, limit: PAGE } : { offset: offset ?? 0, limit: PAGE },
    ),
  );
  const targetRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (offset === null && chunks.data) targetRef.current?.scrollIntoView({ block: "center" });
  }, [chunks.data, offset]);

  const first = chunks.data?.chunks[0]?.ordinal ?? 0;
  const total = chunks.data?.total ?? 0;
  const d = doc.data;

  return (
    <PageBody className="max-w-4xl">
      <ErrorState error={doc.error} onRetry={doc.reload} />
      {d ? (
        <PageHeader
          title={d.title}
          description={`${d.originalFilename}${d.pageCount ? ` · ${d.pageCount} pages` : ""} · ${d.chunkCount} passages`}
          actions={
            <>
              <Badge variant={d.status === "READY" ? "success" : "warning"}>{d.status}</Badge>
              <Button asChild variant="outline" size="sm">
                <a href={`/api/documents/${d.id}/file`} download>
                  <Download aria-hidden /> Original file
                </a>
              </Button>
            </>
          }
        />
      ) : null}
      {d?.errorMessage ? <p className="text-sm text-destructive">{d.errorMessage}</p> : null}
      <ErrorState error={chunks.error} onRetry={chunks.reload} />
      {chunks.loading && !chunks.data ? <LoadingState /> : null}
      {chunks.data ? (
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            Passages {total ? first + 1 : 0}–{first + chunks.data.chunks.length} of {total}
          </p>
          <ol className="flex flex-col gap-3">
            {chunks.data.chunks.map((c) => (
              <li
                key={c.id}
                id={`chunk-${c.id}`}
                ref={c.id === target ? targetRef : undefined}
                className={cn(
                  "scroll-mt-20 rounded-lg border p-4",
                  c.id === target && "border-amber-400 bg-amber-50/60 dark:bg-amber-950/30",
                )}
              >
                <p className="mb-2 text-xs text-muted-foreground">
                  #{c.ordinal + 1}
                  {c.headingPath ? ` · ${c.headingPath}` : ""}
                  {c.pageStart !== null
                    ? ` · p. ${c.pageStart}${c.pageEnd !== c.pageStart && c.pageEnd ? `–${c.pageEnd}` : ""}`
                    : ""}
                </p>
                <p className="text-sm whitespace-pre-wrap">{c.text}</p>
              </li>
            ))}
          </ol>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={first === 0}
              onClick={() => setOffset(Math.max(0, first - PAGE))}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              disabled={first + chunks.data.chunks.length >= total}
              onClick={() => setOffset(first + PAGE)}
            >
              Next
            </Button>
          </div>
        </>
      ) : null}
    </PageBody>
  );
}

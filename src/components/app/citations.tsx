import Link from "next/link";
import { CheckCircle2, CircleHelp } from "lucide-react";
import type { CitationDto } from "@/contracts/ai";

function where(c: CitationDto) {
  const page =
    c.pageStart !== null
      ? `p. ${c.pageStart}${c.pageEnd && c.pageEnd !== c.pageStart ? `–${c.pageEnd}` : ""}`
      : null;
  return [c.headingPath, page].filter(Boolean).join(" · ");
}

export function Citations({ citations, label = "Sources" }: { citations: CitationDto[]; label?: string }) {
  if (!citations.length) return null;
  return (
    <div className="mt-3 border-t pt-3">
      <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <ol className="flex flex-col gap-2">
        {citations.map((c, i) => (
          <li key={`${c.chunkId}-${i}`} className="text-sm">
            <Link
              href={`/documents/${c.documentId}?chunk=${c.chunkId}`}
              className="font-medium text-primary underline-offset-2 hover:underline"
            >
              [{i + 1}] {c.documentTitle}
            </Link>
            {where(c) ? <span className="text-muted-foreground"> — {where(c)}</span> : null}
            {c.quote ? (
              <blockquote className="mt-1 flex gap-1.5 border-l-2 pl-2 text-muted-foreground">
                {c.quoteVerified ? (
                  <CheckCircle2
                    className="mt-0.5 size-3.5 shrink-0 text-emerald-600"
                    aria-label="Quote found in source"
                  />
                ) : (
                  <CircleHelp
                    className="mt-0.5 size-3.5 shrink-0 text-amber-600"
                    aria-label="Quote not found verbatim in source"
                  />
                )}
                <span>“{c.quote}”</span>
              </blockquote>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}

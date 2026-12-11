import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

/**
 * Renders Markdown safely: raw HTML is never rendered (react-markdown escapes it by default) and
 * only http(s), mailto and in-app links are kept.
 */
export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div
      className={cn(
        "text-sm leading-relaxed [&_a]:text-primary [&_a]:underline [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_h1]:mt-4 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mt-3 [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_table]:my-2 [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2 [&_ul]:list-disc [&_ul]:pl-5",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url) => {
          if (/^(https?:|mailto:)/i.test(url)) return url;
          const m = /^paw:\/\/documents\/([0-9a-f-]{36})(?:#chunk-([0-9a-f-]{36}))?$/i.exec(url);
          if (m) return `/documents/${m[1]}${m[2] ? `?chunk=${m[2]}` : ""}`;
          if (url.startsWith("/") && !url.startsWith("//")) return url;
          return "";
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

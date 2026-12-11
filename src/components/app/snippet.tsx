import { HIGHLIGHT_END, HIGHLIGHT_START } from "@/contracts/documents";

/** Renders a search snippet, turning ⟦match⟧ markers into <mark> (as text, never as HTML). */
export function Snippet({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest.length) {
    const s = rest.indexOf(HIGHLIGHT_START);
    if (s < 0) {
      parts.push(rest);
      break;
    }
    const e = rest.indexOf(HIGHLIGHT_END, s + 1);
    if (e < 0) {
      parts.push(rest.replace(HIGHLIGHT_START, ""));
      break;
    }
    if (s > 0) parts.push(rest.slice(0, s));
    parts.push(
      <mark key={key++} className="rounded bg-amber-200/70 px-0.5 text-foreground dark:bg-amber-700/50">
        {rest.slice(s + 1, e)}
      </mark>,
    );
    rest = rest.slice(e + 1);
  }
  return <>{parts}</>;
}

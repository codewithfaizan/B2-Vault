/**
 * Parses model output as JSON. Structured output normally returns bare JSON, but models
 * occasionally wrap it in a Markdown code fence; that wrapper is tolerated, nothing else is.
 * Returns `undefined` when the text is not valid JSON.
 */
export function parseModelJson(text: string): unknown {
  let t = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/i.exec(t);
  if (fenced) t = fenced[1]!.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return undefined;
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return undefined;
  }
}

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** A metric with the minimum value the pipeline must keep (higher is better). */
export interface Metric {
  name: string;
  value: number;
  threshold: number;
}

export interface EvalReport {
  suite: string;
  provider: string;
  cases: number;
  metrics: Metric[];
  failures: Array<{ case: string; reason: string }>;
}

export function loadDataset<T>(name: string): T {
  return JSON.parse(readFileSync(path.join("tests", "evals", "datasets", name), "utf8")) as T;
}

export const ratio = (n: number, d: number) => (d === 0 ? 1 : n / d);

/**
 * Writes `eval-results/<suite>.json` (uploaded by CI) and prints a compact table, so a change in
 * quality is visible in the log even when every threshold still passes.
 */
export function writeReport(r: EvalReport): void {
  mkdirSync("eval-results", { recursive: true });
  writeFileSync(path.join("eval-results", `${r.suite}.json`), JSON.stringify(r, null, 2));
  const rows = r.metrics.map(
    (m) =>
      `  ${m.value >= m.threshold ? "✔" : "✘"} ${m.name.padEnd(28)} ${m.value.toFixed(3)}  (min ${m.threshold})`,
  );
  console.log(`\n[eval] ${r.suite} — ${r.cases} cases, provider=${r.provider}\n${rows.join("\n")}`);
  for (const f of r.failures.slice(0, 10)) console.log(`  · ${f.case}: ${f.reason}`);
}

export function belowThreshold(r: EvalReport): Metric[] {
  return r.metrics.filter((m) => m.value < m.threshold);
}

/**
 * Pure Markdown/Obsidian rendering: turns workspace data into a deterministic set of files.
 * The same input always yields byte-identical output, so vault sync can tell "unchanged"
 * apart from "edited in the vault" by content hash alone.
 */
import { createHash } from "node:crypto";
import { stringify as stringifyYaml } from "yaml";
import { slugify } from "./text";

/** Folder created inside the vault (and at the root of the zip export). */
export const EXPORT_ROOT = "PersonalAIWorkspace";

/** Front matter keys this app owns; they are never imported back as user metadata. */
export const RESERVED_KEYS = ["paw_id", "paw_type", "paw_version", "paw_exported_from"] as const;

export interface ExportNote {
  id: string;
  title: string;
  slug: string;
  body: string;
  frontmatter: Record<string, unknown>;
  source: "MANUAL" | "GENERATED" | "IMPORTED";
  version: number;
  examId: string | null;
  topicId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExportTopic {
  id: string;
  title: string;
  subjectName: string;
  mastery: number | null;
  prerequisiteIds: string[];
}

export interface ExportTask {
  scheduledDate: string;
  title: string;
  kind: string;
  plannedMinutes: number;
  status: string;
  topicId: string | null;
}

export interface ExportExam {
  id: string;
  name: string;
  description: string;
  targetDate: string;
  status: string;
  topics: ExportTopic[];
  plan: {
    versionNumber: number;
    feasibility: string;
    summary: string;
    startDate: string;
    targetDate: string;
    tasks: ExportTask[];
  } | null;
}

export interface ExportInput {
  exams: ExportExam[];
  notes: ExportNote[];
}

export interface ExportFile {
  /** Path relative to the export root, always forward slashes, ends with .md. */
  path: string;
  content: string;
}

export function sha256(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Validates a vault-relative path: no absolute paths, no `..`, no hidden/system segments. */
export function isSafeRelativePath(p: string): boolean {
  if (!p || p.length > 400 || p.includes("\0") || p.includes("\\")) return false;
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) return false;
  return p.split("/").every((seg) => seg !== "" && seg !== "." && seg !== ".." && !seg.startsWith("."));
}

function yamlBlock(data: Record<string, unknown>): string {
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== null));
  if (!Object.keys(clean).length) return "";
  return `---\n${stringifyYaml(clean, { lineWidth: 0 }).trimEnd()}\n---\n\n`;
}

/** Escapes characters that would break a wikilink alias. */
function linkAlias(s: string): string {
  return s
    .replace(/[[\]|#^]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function wikilink(path: string, alias?: string): string {
  const target = path.replace(/\.md$/, "");
  return alias ? `[[${target}|${linkAlias(alias)}]]` : `[[${target}]]`;
}

export const notePath = (n: Pick<ExportNote, "slug">) => `Notes/${n.slug}.md`;
export const examPath = (e: Pick<ExportExam, "name">) => `Exams/${slugify(e.name, 60)}.md`;
export const roadmapPath = (e: Pick<ExportExam, "name">) => `Roadmaps/${slugify(e.name, 60)}-roadmap.md`;

/** Strips any front matter the body itself carries (the export writes its own). */
function stripLeadingFrontMatter(body: string): string {
  return body.replace(/^﻿?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "");
}

export function renderNote(n: ExportNote, examName: string | null): string {
  const user = Object.fromEntries(
    Object.entries(n.frontmatter).filter(([k]) => !(RESERVED_KEYS as readonly string[]).includes(k)),
  );
  const fm = {
    paw_id: n.id,
    paw_type: "note",
    paw_version: n.version,
    title: n.title,
    source: n.source.toLowerCase(),
    ...(examName ? { exam: examName } : {}),
    created: n.createdAt,
    updated: n.updatedAt,
    ...user,
  };
  const body = stripLeadingFrontMatter(n.body).replace(/\r\n?/g, "\n").trimEnd();
  return `${yamlBlock(fm)}${body}\n`;
}

function pct(m: number | null): string {
  return m === null ? "not assessed" : `${Math.round(m * 100)}%`;
}

export function renderExam(e: ExportExam, topicNotes: Map<string, ExportNote>): string {
  const fm = {
    paw_id: e.id,
    paw_type: "exam",
    title: e.name,
    target_date: e.targetDate,
    status: e.status.toLowerCase(),
    tags: ["exam"],
  };
  const lines = [`# ${e.name}`, ""];
  if (e.description) lines.push(e.description, "");
  lines.push(`Target date: **${e.targetDate}**`, "");
  if (e.plan) lines.push(`Roadmap: ${wikilink(`${EXPORT_ROOT}/${roadmapPath(e)}`, `${e.name} roadmap`)}`, "");
  const bySubject = new Map<string, ExportTopic[]>();
  for (const t of e.topics) bySubject.set(t.subjectName, [...(bySubject.get(t.subjectName) ?? []), t]);
  const titleOf = new Map(e.topics.map((t) => [t.id, t.title]));
  lines.push("## Syllabus", "");
  if (!e.topics.length) lines.push("_No topics yet._", "");
  for (const [subject, topics] of bySubject) {
    lines.push(`### ${subject}`, "");
    for (const t of topics) {
      const note = topicNotes.get(t.id);
      const name = note ? wikilink(`${EXPORT_ROOT}/${notePath(note)}`, t.title) : t.title;
      const prereq = t.prerequisiteIds.map((id) => titleOf.get(id)).filter(Boolean);
      lines.push(
        `- ${name} — mastery ${pct(t.mastery)}${prereq.length ? ` (after: ${prereq.join(", ")})` : ""}`,
      );
    }
    lines.push("");
  }
  return `${yamlBlock(fm)}${lines.join("\n").trimEnd()}\n`;
}

export function renderRoadmap(e: ExportExam, topicNotes: Map<string, ExportNote>): string {
  const p = e.plan!;
  const fm = {
    paw_type: "roadmap",
    exam: e.name,
    plan_version: p.versionNumber,
    feasibility: p.feasibility.toLowerCase(),
    start_date: p.startDate,
    target_date: p.targetDate,
    tags: ["roadmap"],
  };
  const lines = [
    `# ${e.name} — roadmap (v${p.versionNumber})`,
    "",
    `Exam: ${wikilink(`${EXPORT_ROOT}/${examPath(e)}`, e.name)}`,
    "",
  ];
  if (p.summary) lines.push(p.summary, "");
  const byDate = new Map<string, ExportTask[]>();
  for (const t of p.tasks) byDate.set(t.scheduledDate, [...(byDate.get(t.scheduledDate) ?? []), t]);
  for (const [date, tasks] of [...byDate].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`## ${date}`, "");
    for (const t of tasks) {
      const done = t.status === "DONE" ? "x" : t.status === "SKIPPED" ? "-" : " ";
      const note = t.topicId ? topicNotes.get(t.topicId) : undefined;
      const link = note ? ` · ${wikilink(`${EXPORT_ROOT}/${notePath(note)}`, "notes")}` : "";
      lines.push(`- [${done}] ${t.title} (${t.kind.toLowerCase()}, ${t.plannedMinutes} min)${link}`);
    }
    lines.push("");
  }
  return `${yamlBlock(fm)}${lines.join("\n").trimEnd()}\n`;
}

/** Builds every export file, sorted by path. Deterministic for a given input. */
export function buildExport(input: ExportInput): ExportFile[] {
  const examName = new Map(input.exams.map((e) => [e.id, e.name]));
  // The most recently updated note per topic is the one exam pages and roadmaps link to.
  const topicNotes = new Map<string, ExportNote>();
  for (const n of [...input.notes].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)))
    if (n.topicId) topicNotes.set(n.topicId, n);

  const files: ExportFile[] = [];
  for (const n of input.notes)
    files.push({
      path: notePath(n),
      content: renderNote(n, n.examId ? (examName.get(n.examId) ?? null) : null),
    });
  for (const e of input.exams) {
    files.push({ path: examPath(e), content: renderExam(e, topicNotes) });
    if (e.plan) files.push({ path: roadmapPath(e), content: renderRoadmap(e, topicNotes) });
  }

  const index = [
    "# Personal AI Workspace",
    "",
    "Exported from the study workspace. Files here are regenerated on export; edits made in the vault are detected and never overwritten silently.",
    "",
  ];
  if (input.exams.length) {
    index.push("## Exams", "");
    for (const e of input.exams) {
      index.push(
        `- ${wikilink(`${EXPORT_ROOT}/${examPath(e)}`, e.name)} — ${e.targetDate}${e.plan ? ` · ${wikilink(`${EXPORT_ROOT}/${roadmapPath(e)}`, "roadmap")}` : ""}`,
      );
    }
    index.push("");
  }
  if (input.notes.length) {
    index.push("## Notes", "");
    for (const n of [...input.notes].sort((a, b) => a.title.localeCompare(b.title)))
      index.push(`- ${wikilink(`${EXPORT_ROOT}/${notePath(n)}`, n.title)}`);
    index.push("");
  }
  files.push({ path: "Index.md", content: `${index.join("\n").trimEnd()}\n` });

  // Exam slugs can collide after slugification ("A+B" / "A-B"): disambiguate deterministically.
  const seen = new Map<string, number>();
  for (const f of files) {
    const n = seen.get(f.path) ?? 0;
    seen.set(f.path, n + 1);
    if (n) f.path = f.path.replace(/\.md$/, `-${n + 1}.md`);
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

// ── Import ──────────────────────────────────────────────────────────────────

const FM_KEY = /^[A-Za-z][\w-]{0,39}$/;

/** Reduces arbitrary YAML front matter to the shape the notes API accepts. */
export function sanitizeFrontmatter(
  data: Record<string, unknown>,
): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {};
  for (const [k, v] of Object.entries(data)) {
    if (Object.keys(out).length >= 30) break;
    if (!FM_KEY.test(k) || (RESERVED_KEYS as readonly string[]).includes(k) || k === "title") continue;
    if (typeof v === "string") out[k] = v.slice(0, 1000);
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "boolean") out[k] = v;
    else if (v instanceof Date) out[k] = v.toISOString();
    else if (Array.isArray(v))
      out[k] = v
        .filter((x) => typeof x === "string" || typeof x === "number")
        .slice(0, 50)
        .map((x) => String(x).slice(0, 300));
  }
  return out;
}

/** Title for an imported file: front matter `title`, then the first H1, then the file name. */
export function importTitle(data: Record<string, unknown>, body: string, filePath: string): string {
  if (typeof data.title === "string" && data.title.trim()) return data.title.trim().slice(0, 200);
  const h1 = /^#\s+(.+?)\s*#*\s*$/m.exec(body);
  if (h1?.[1]) return h1[1].trim().slice(0, 200);
  const base = filePath.split("/").pop() ?? "Untitled";
  return (
    base
      .replace(/\.(md|markdown)$/i, "")
      .trim()
      .slice(0, 200) || "Untitled"
  );
}

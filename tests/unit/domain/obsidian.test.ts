import { describe, expect, it } from "vitest";
import { splitFrontMatter } from "@/server/documents/extract-markdown";
import {
  buildExport,
  importTitle,
  isSafeRelativePath,
  sanitizeFrontmatter,
  wikilink,
  type ExportInput,
} from "@/server/domain/obsidian";

const input: ExportInput = {
  exams: [
    {
      id: "e1",
      name: "Physics Finals",
      description: "Spring term",
      targetDate: "2027-01-10",
      status: "ACTIVE",
      topics: [
        { id: "t1", title: "Kinematics", subjectName: "Mechanics", mastery: 0.42, prerequisiteIds: [] },
        { id: "t2", title: "Dynamics", subjectName: "Mechanics", mastery: null, prerequisiteIds: ["t1"] },
      ],
      plan: {
        versionNumber: 2,
        feasibility: "FEASIBLE",
        summary: "Two topics over three weeks.",
        startDate: "2026-12-06",
        targetDate: "2027-01-10",
        tasks: [
          {
            scheduledDate: "2026-12-07",
            title: "Learn Dynamics",
            kind: "LEARN",
            plannedMinutes: 45,
            status: "PENDING",
            topicId: "t2",
          },
          {
            scheduledDate: "2026-12-06",
            title: "Learn Kinematics",
            kind: "LEARN",
            plannedMinutes: 60,
            status: "DONE",
            topicId: "t1",
          },
        ],
      },
    },
  ],
  notes: [
    {
      id: "n1",
      title: "Kinematics [summary] | key ideas",
      slug: "kinematics-summary",
      body: "---\nstale: yes\n---\n# Kinematics\r\nVelocity is the rate of change of position.\n\n",
      frontmatter: { tags: ["physics"], paw_id: "spoofed" },
      source: "MANUAL",
      version: 3,
      examId: "e1",
      topicId: "t1",
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-02T10:00:00.000Z",
    },
  ],
};

describe("obsidian export", () => {
  it("is deterministic and sorted", () => {
    const a = buildExport(input);
    const b = buildExport(structuredClone(input));
    expect(a).toEqual(b);
    expect(a.map((f) => f.path)).toEqual([
      "Exams/physics-finals.md",
      "Index.md",
      "Notes/kinematics-summary.md",
      "Roadmaps/physics-finals-roadmap.md",
    ]);
  });

  it("writes valid YAML front matter owned by the app and keeps user metadata", () => {
    const note = buildExport(input).find((f) => f.path.startsWith("Notes/"))!;
    const { data, body } = splitFrontMatter(note.content);
    expect(data).toMatchObject({
      paw_id: "n1",
      paw_type: "note",
      paw_version: 3,
      title: "Kinematics [summary] | key ideas",
      source: "manual",
      exam: "Physics Finals",
      tags: ["physics"],
    });
    // The note's own stale front matter and CRLFs are not carried into the body.
    expect(body.replace(/^\n/, "")).toBe("# Kinematics\nVelocity is the rate of change of position.\n");
  });

  it("links exam pages, roadmaps and topic notes with wikilinks", () => {
    const files = buildExport(input);
    const exam = files.find((f) => f.path.startsWith("Exams/"))!.content;
    expect(exam).toContain("[[PersonalAIWorkspace/Notes/kinematics-summary|Kinematics]]");
    expect(exam).toContain("(after: Kinematics)");
    expect(exam).toContain("mastery 42%");
    expect(exam).toContain("[[PersonalAIWorkspace/Roadmaps/physics-finals-roadmap|Physics Finals roadmap]]");
    const roadmap = files.find((f) => f.path.startsWith("Roadmaps/"))!.content;
    expect(roadmap.indexOf("## 2026-12-06")).toBeLessThan(roadmap.indexOf("## 2026-12-07"));
    expect(roadmap).toContain("- [x] Learn Kinematics (learn, 60 min)");
    expect(roadmap).toContain("- [ ] Learn Dynamics");
    const index = files.find((f) => f.path === "Index.md")!.content;
    expect(index).toContain("[[PersonalAIWorkspace/Notes/kinematics-summary|Kinematics summary key ideas]]");
  });

  it("escapes characters that would break a wikilink alias", () => {
    expect(wikilink("a/b.md", "x|y]]#z")).toBe("[[a/b|x y z]]");
  });

  it("disambiguates colliding exam slugs", () => {
    const twin = { ...input.exams[0]!, id: "e2", name: "Physics-Finals", plan: null };
    const paths = buildExport({ exams: [input.exams[0]!, twin], notes: [] }).map((f) => f.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toContain("Exams/physics-finals-2.md");
  });
});

describe("import helpers", () => {
  it.each([
    ["Notes/a.md", true],
    ["deep/folder/note.md", true],
    ["../escape.md", false],
    ["/abs.md", false],
    ["C:/win.md", false],
    [".obsidian/workspace.md", false],
    ["a\\b.md", false],
    ["a//b.md", false],
  ])("isSafeRelativePath(%s) = %s", (p, ok) => {
    expect(isSafeRelativePath(p)).toBe(ok);
  });

  it("sanitizes front matter to the accepted shape", () => {
    const out = sanitizeFrontmatter({
      tags: ["a", 1, { x: 1 }],
      paw_id: "x",
      title: "dropped (stored separately)",
      "bad key": 1,
      nested: { a: 1 },
      when: new Date("2026-01-01T00:00:00Z"),
      ok: true,
      n: Number.NaN,
    });
    expect(out).toEqual({ tags: ["a", "1"], when: "2026-01-01T00:00:00.000Z", ok: true });
  });

  it("picks a title from front matter, then H1, then the file name", () => {
    expect(importTitle({ title: " FM " }, "# H1", "x.md")).toBe("FM");
    expect(importTitle({}, "intro\n# Heading One #\n", "x.md")).toBe("Heading One");
    expect(importTitle({}, "no heading", "folder/My Note.md")).toBe("My Note");
  });
});

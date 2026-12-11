import { describe, expect, it } from "vitest";
import { extractMarkdown } from "@/server/documents/extract-markdown";
import { extractPlainText } from "@/server/documents/extract-text";
import { blocksToSyllabus, cleanTitle, countDraftTopics } from "@/server/domain/syllabus-extract";

const titles = (d: ReturnType<typeof blocksToSyllabus>) =>
  d.subjects.map((s) => ({
    name: s.name,
    topics: s.topics.map((t) => [t.title, t.children.map((c) => c.title)]),
  }));

describe("syllabus extraction (deterministic)", () => {
  it("maps headings to subjects/topics and list items to sub-topics, skipping the document title", () => {
    const md = `# Physics Syllabus 2027

## Unit 1: Mechanics (40%)

### 1.1 Kinematics
- Displacement and velocity
- Uniform acceleration

### 1.2 Dynamics
Newton's laws applied to particles.

## Unit 2: Thermodynamics (60%)

### Heat and temperature
### Entropy
`;
    const d = blocksToSyllabus(extractMarkdown(md).blocks, "physics");
    expect(titles(d)).toEqual([
      {
        name: "Mechanics",
        topics: [
          ["Kinematics", ["Displacement and velocity", "Uniform acceleration"]],
          ["Dynamics", []],
        ],
      },
      {
        name: "Thermodynamics",
        topics: [
          ["Heat and temperature", []],
          ["Entropy", []],
        ],
      },
    ]);
    expect(d.subjects.map((s) => s.officialWeight)).toEqual([40, 60]);
    expect(d.subjects[0]!.topics[1]!.description).toBe("Newton's laws applied to particles.");
  });

  it("uses list items under subject headings as topics, nesting indented or 1.2-style items", () => {
    const md = `## Chemistry
1. Atomic structure
   - Electron configuration
2. Bonding
2.1 Ionic bonding
2.2 Covalent bonding
`;
    const d = blocksToSyllabus(extractMarkdown(md).blocks);
    expect(titles(d)).toEqual([
      {
        name: "Chemistry",
        topics: [
          ["Atomic structure", ["Electron configuration"]],
          ["Bonding", ["Ionic bonding", "Covalent bonding"]],
        ],
      },
    ]);
  });

  it("treats a flat heading list as topics of one subject", () => {
    const d = blocksToSyllabus(
      extractMarkdown(
        "# Biology\n\n## Cells\n\nCell structure.\n\n## Genetics\n\nDNA.\n\n## Evolution\n\nSelection.\n",
      ).blocks,
    );
    expect(titles(d)).toEqual([
      {
        name: "Biology",
        topics: [
          ["Cells", []],
          ["Genetics", []],
          ["Evolution", []],
        ],
      },
    ]);
  });

  it("extracts numbered lines from plain text without headings", () => {
    const text = "1. Algebra\n2. Geometry\n3. Probability\n";
    const d = blocksToSyllabus(extractPlainText(text).blocks, "Maths");
    expect(d.subjects).toHaveLength(1);
    expect(d.subjects[0]!.topics.map((t) => t.title)).toEqual(["Algebra", "Geometry", "Probability"]);
  });

  it("de-duplicates siblings and reports when no structure exists", () => {
    const d = blocksToSyllabus(extractMarkdown("## S\n- Optics\n- optics\n- OPTICS!\n").blocks);
    expect(d.subjects[0]!.topics.map((t) => t.title)).toEqual(["Optics"]);
    expect(blocksToSyllabus([]).warnings).toContain("no_structure_found");
    expect(countDraftTopics(d)).toBe(1);
  });

  it("cleans numbering, trailing punctuation and weights from titles", () => {
    expect(cleanTitle("2.3.1 Wave optics:")).toEqual({ title: "Wave optics", weight: null });
    expect(cleanTitle("Unit 4 - Electricity (25%)")).toEqual({ title: "Electricity", weight: 25 });
    expect(cleanTitle("Module IV: Waves")).toEqual({ title: "Waves", weight: null });
  });
});

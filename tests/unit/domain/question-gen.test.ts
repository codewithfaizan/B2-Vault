import { describe, expect, it } from "vitest";
import { generateQuestions, seededRandom, type GenTopic } from "@/server/domain/question-gen";

const topic = (id: string, title: string, childTitles: string[] = []): GenTopic => ({
  id,
  title,
  description: "",
  objectives: [],
  childTitles,
});
const topics = [
  topic("t1", "Entropy"),
  topic("t2", "Heat transfer"),
  topic("t3", "Kinematics", ["Velocity", "Acceleration"]),
  topic("t4", "Dynamics"),
];
const sources = [
  {
    chunkId: "c1",
    topicId: "t1",
    text: "Entropy measures disorder. In an isolated system the total disorder never decreases over time. This is the second law of thermodynamics.",
  },
  {
    chunkId: "c3",
    topicId: "t3",
    text: "Velocity is the rate of change of displacement with respect to time.",
  },
];

describe("deterministic question generation", () => {
  it("is deterministic for the same seed", () => {
    const a = generateQuestions({
      topics,
      allTopics: topics,
      sources,
      count: 6,
      types: ["MCQ", "SHORT", "LONG"],
      seed: "s",
    });
    const b = generateQuestions({
      topics,
      allTopics: topics,
      sources,
      count: 6,
      types: ["MCQ", "SHORT", "LONG"],
      seed: "s",
    });
    expect(a).toEqual(b);
    expect(a).toHaveLength(6);
    expect(seededRandom("x")()).toBe(seededRandom("x")());
  });

  it("builds MCQs from material without leaking the answer in the statement", () => {
    const qs = generateQuestions({
      topics: [topics[0]!],
      allTopics: topics,
      sources,
      count: 1,
      types: ["MCQ"],
      seed: "k",
    });
    const q = qs[0]!;
    expect(q.type).toBe("MCQ");
    expect(q.options).toHaveLength(4);
    expect(new Set(q.options).size).toBe(4);
    expect(q.options[q.correctOptionIndex!]).toBe("Entropy");
    expect(q.prompt.toLowerCase()).not.toContain("entropy");
    expect(q.sourceChunkIds).toEqual(["c1"]);
  });

  it("falls back to a short-answer question when an MCQ cannot be built", () => {
    // No material for "Dynamics", so no statement to ask about.
    const qs = generateQuestions({
      topics: [topics[3]!],
      allTopics: topics,
      sources,
      count: 1,
      types: ["MCQ"],
      seed: "k",
    });
    expect(qs[0]).toMatchObject({ type: "SHORT", topicId: "t4", maxPoints: 3 });
    expect(qs[0]!.rubric.reduce((s, c) => s + c.points, 0)).toBe(3);
  });

  it("long questions cover sub-topics and have a consistent rubric", () => {
    const [q] = generateQuestions({
      topics: [topics[2]!],
      allTopics: topics,
      sources,
      count: 1,
      types: ["LONG"],
      seed: "k",
    });
    expect(q!.prompt).toContain("Velocity, Acceleration");
    expect(q!.maxPoints).toBe(q!.rubric.reduce((s, c) => s + c.points, 0));
  });

  it("returns nothing without topics or types and never duplicates a question", () => {
    expect(
      generateQuestions({ topics: [], allTopics: [], sources: [], count: 3, types: ["SHORT"], seed: "s" }),
    ).toEqual([]);
    const qs = generateQuestions({
      topics: [topics[3]!],
      allTopics: topics,
      sources: [],
      count: 5,
      types: ["SHORT"],
      seed: "s",
    });
    expect(qs).toHaveLength(1);
  });
});

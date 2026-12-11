import { describe, expect, it } from "vitest";
import { addDays, diffDays, weekdayOf } from "@/server/domain/dates";
import {
  generatePlan,
  MIN_SLICE,
  topicWorkload,
  type PlannerInput,
  type PlannerTopic,
} from "@/server/domain/planner";

const START = "2027-01-04"; // Monday

function topic(id: string, over: Partial<PlannerTopic> = {}): PlannerTopic {
  return {
    id,
    title: `Topic ${id}`,
    subjectId: "s1",
    subjectName: "Physics",
    parentId: null,
    estimatedMinutes: 60,
    difficulty: 3,
    mastery: 0,
    weight: null,
    ...over,
  };
}

function input(over: Partial<PlannerInput> = {}): PlannerInput {
  return {
    startDate: START,
    targetDate: addDays(START, 21),
    weekdayMinutes: [60, 90, 90, 90, 90, 90, 60],
    sessionMinutes: 45,
    topics: ["a", "b", "c", "d"].map((id) => topic(id)),
    prerequisites: [],
    ...over,
  };
}

const learnDays = (r: ReturnType<typeof generatePlan>, id: string) =>
  r.tasks.filter((t) => t.topicId === id && t.kind === "LEARN");

describe("planner", () => {
  it("is deterministic: identical input gives identical output", () => {
    const i = input({ prerequisites: [{ topicId: "b", prerequisiteId: "a" }] });
    expect(JSON.stringify(generatePlan(i))).toBe(JSON.stringify(generatePlan(structuredClone(i))));
  });

  it("never exceeds daily capacity and only schedules between start and the day before the exam", () => {
    const i = input({
      topics: Array.from({ length: 12 }, (_, k) => topic(`t${k}`, { estimatedMinutes: 120 })),
    });
    const r = generatePlan(i);
    const perDay = new Map<string, number>();
    for (const t of r.tasks) perDay.set(t.date, (perDay.get(t.date) ?? 0) + t.minutes);
    for (const [date, minutes] of perDay) {
      expect(minutes).toBeLessThanOrEqual(i.weekdayMinutes[weekdayOf(date)]!);
      expect(diffDays(START, date)).toBeGreaterThanOrEqual(0);
      expect(diffDays(date, i.targetDate)).toBeGreaterThan(0);
    }
    for (const t of r.tasks) expect(t.minutes).toBeGreaterThan(0);
  });

  it("schedules prerequisites before dependents", () => {
    const r = generatePlan(
      input({
        topics: [topic("calc"), topic("kin"), topic("dyn")],
        // listed in "wrong" order on purpose: dyn needs kin needs calc
        prerequisites: [
          { topicId: "dyn", prerequisiteId: "kin" },
          { topicId: "kin", prerequisiteId: "calc" },
        ],
      }),
    );
    const pos = (id: string, which: "first" | "last") => {
      const ts = r.tasks.filter((t) => t.topicId === id && t.kind !== "REVISE");
      return which === "first" ? ts[0]!.position : ts[ts.length - 1]!.position;
    };
    expect(pos("calc", "last")).toBeLessThan(pos("kin", "first"));
    expect(pos("kin", "last")).toBeLessThan(pos("dyn", "first"));
  });

  it("expands prerequisites declared on parent topics to their leaves, and never schedules parents", () => {
    const r = generatePlan(
      input({
        topics: [
          topic("mech"),
          topic("m1", { parentId: "mech" }),
          topic("m2", { parentId: "mech" }),
          topic("thermo"),
        ],
        prerequisites: [{ topicId: "thermo", prerequisiteId: "mech" }],
      }),
    );
    expect(r.tasks.some((t) => t.topicId === "mech")).toBe(false);
    const firstThermo = learnDays(r, "thermo")[0]!.position;
    for (const leaf of ["m1", "m2"]) expect(learnDays(r, leaf).at(-1)!.position).toBeLessThan(firstThermo);
  });

  it("produces contiguous positions ordered by date", () => {
    const r = generatePlan(input());
    r.tasks.forEach((t, i) => expect(t.position).toBe(i));
    for (let i = 1; i < r.tasks.length; i++) expect(r.tasks[i]!.date >= r.tasks[i - 1]!.date).toBe(true);
  });

  it("is FEASIBLE with ample time, reserves a revision window and a mock exam", () => {
    const r = generatePlan(input());
    expect(r.feasibility).toBe("FEASIBLE");
    expect(r.unscheduledTopicIds).toEqual([]);
    expect(r.revisionStartDate).not.toBeNull();
    const revise = r.tasks.filter((t) => t.kind === "REVISE");
    expect(new Set(revise.map((t) => t.topicId))).toEqual(new Set(["a", "b", "c", "d"]));
    for (const t of revise) expect(t.date >= r.revisionStartDate!).toBe(true);
    const mock = r.tasks.filter((t) => t.kind === "MOCK_EXAM");
    expect(mock).toHaveLength(1);
    expect(mock[0]!.date).toBe(addDays(START, 20));
    expect(r.scheduledMinutes).toBe(r.tasks.reduce((a, t) => a + t.minutes, 0));
  });

  it("is INFEASIBLE when topics do not fit, and blocks dependents of unscheduled topics", () => {
    const r = generatePlan(
      input({
        targetDate: addDays(START, 3),
        topics: [
          topic("big", { estimatedMinutes: 2000 }),
          topic("small"),
          topic("after", { estimatedMinutes: 30 }),
        ],
        prerequisites: [{ topicId: "after", prerequisiteId: "big" }],
      }),
    );
    expect(r.feasibility).toBe("INFEASIBLE");
    expect(r.unscheduledTopicIds).toEqual(expect.arrayContaining(["big", "after"]));
    expect(r.unscheduledTopicIds).not.toContain("small");
    expect(r.warnings.map((w) => w.code)).toContain("UNSCHEDULED_TOPICS");
  });

  it("is TIGHT when the plan uses most of the available time", () => {
    const r = generatePlan(
      input({
        targetDate: addDays(START, 14),
        weekdayMinutes: [60, 60, 60, 60, 60, 60, 60],
        topics: [topic("a", { estimatedMinutes: 500 })],
      }),
    );
    expect(r.feasibility).toBe("TIGHT");
  });

  it("reports empty inputs with explicit warnings", () => {
    expect(generatePlan(input({ topics: [] })).warnings[0]!.code).toBe("NO_TOPICS");
    expect(generatePlan(input({ targetDate: START })).warnings[0]!.code).toBe("NO_STUDY_DAYS");
    expect(generatePlan(input({ weekdayMinutes: [0, 0, 0, 0, 0, 0, 0] })).warnings[0]!.code).toBe(
      "NO_AVAILABILITY",
    );
    for (const r of [
      generatePlan(input({ topics: [] })),
      generatePlan(input({ targetDate: addDays(START, -2) })),
    ]) {
      expect(r.feasibility).toBe("INFEASIBLE");
      expect(r.tasks).toEqual([]);
    }
  });

  it("skips learning for mastered topics but still revises them", () => {
    const r = generatePlan(input({ topics: [topic("known", { mastery: 0.95 }), topic("new")] }));
    expect(r.tasks.filter((t) => t.topicId === "known").map((t) => t.kind)).toEqual(["REVISE"]);
    expect(learnDays(r, "new").length).toBeGreaterThan(0);
  });

  it("subtracts learning already done and boosts weak topics with remedial practice", () => {
    const base = topic("x", { estimatedMinutes: 120 });
    expect(topicWorkload(base, 60).learn).toBe(topicWorkload(base).learn - 60);
    expect(topicWorkload(base, 1000).learn).toBe(0);
    const weak = topicWorkload(base, 0, true);
    expect(weak.practice).toBeGreaterThan(topicWorkload(base).practice);

    const r = generatePlan(input({ topics: [topic("p"), topic("q")], weakTopicIds: ["q"] }));
    expect(learnDays(r, "q")[0]!.position).toBeLessThan(learnDays(r, "p")[0]!.position);
    expect(r.tasks.some((t) => t.topicId === "q" && t.title.startsWith("Remedial practice"))).toBe(true);
  });

  it("prioritises heavier-weighted, harder, lower-mastery topics among independent topics", () => {
    const r = generatePlan(
      input({
        topics: [
          topic("light", { weight: 10 }),
          topic("heavy", { weight: 40 }),
          topic("mid", { weight: 20, difficulty: 5 }),
        ],
      }),
    );
    const order = ["light", "heavy", "mid"].sort(
      (a, b) => learnDays(r, a)[0]!.position - learnDays(r, b)[0]!.position,
    );
    expect(order).toEqual(["heavy", "mid", "light"]);
  });

  it("splits work into slices no shorter than the minimum except tiny remainders", () => {
    const r = generatePlan(input({ topics: [topic("long", { estimatedMinutes: 400 })] }));
    for (const t of r.tasks.filter((x) => x.kind === "LEARN"))
      expect(t.minutes).toBeGreaterThanOrEqual(MIN_SLICE);
  });
});

/**
 * Deterministic study planner (pure: no I/O, no clock, no randomness).
 *
 * Pipeline: leaf topics → expand prerequisites onto leaves → priority → topological order →
 * per-topic workload (LEARN / PRACTICE / REVISE) → sequential capacity-bounded scheduling →
 * reserved revision window + mock exam → feasibility report.
 *
 * Identical input always yields identical output (asserted by tests). AI may explain a plan but
 * never changes dates, durations or ordering.
 */
import { addDays, diffDays, weekdayOf } from "./dates";
import { findCycle, topologicalOrder, type Edge } from "./graph";

export const PLANNER_VERSION = "planner-2026.12.1";

/** Smallest schedulable slice; day remainders below this are left free. */
export const MIN_SLICE = 15;

export interface PlannerTopic {
  id: string;
  title: string;
  subjectId: string;
  subjectName: string;
  parentId: string | null;
  estimatedMinutes: number;
  difficulty: number; // 1..5
  mastery: number; // 0..1
  weight: number | null; // topic weight, else subject weight, else null
}

export interface PlannerInput {
  startDate: string; // first schedulable day (user's "today")
  targetDate: string; // exam day (not scheduled)
  weekdayMinutes: number[]; // 7 entries, Sunday first
  sessionMinutes: number; // preferred block length
  topics: PlannerTopic[]; // stable order: subject, tree order
  prerequisites: Edge[];
  /** Minutes of LEARN work already done per topic (adaptation). */
  learnedMinutes?: Record<string, number>;
  /** Topics needing remediation (low assessed mastery or regression). */
  weakTopicIds?: string[];
}

export type TaskKind = "LEARN" | "PRACTICE" | "REVISE" | "MOCK_EXAM";

export interface PlannedTask {
  date: string;
  kind: TaskKind;
  topicId: string | null;
  minutes: number;
  title: string;
  rationale: string;
  position: number;
}

export type Feasibility = "FEASIBLE" | "TIGHT" | "INFEASIBLE";

export interface PlanWarning {
  code:
    | "NO_TOPICS"
    | "NO_STUDY_DAYS"
    | "NO_AVAILABILITY"
    | "UNSCHEDULED_TOPICS"
    | "REVISION_INCOMPLETE"
    | "TIGHT_SCHEDULE"
    | "PREREQUISITE_CYCLE";
  message: string;
  topicIds?: string[];
}

export interface PlanResult {
  plannerVersion: string;
  tasks: PlannedTask[];
  feasibility: Feasibility;
  requiredMinutes: number;
  availableMinutes: number;
  scheduledMinutes: number;
  unscheduledTopicIds: string[];
  warnings: PlanWarning[];
  revisionStartDate: string | null;
  summary: string;
}

const round5 = (n: number) => Math.max(0, Math.round(n / 5) * 5);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export interface Workload {
  learn: number;
  practice: number;
  revise: number;
}

/** Minutes of each activity a topic still needs, given mastery and work already done. */
export function topicWorkload(t: PlannerTopic, learned = 0, weak = false): Workload {
  const mastery = clamp(t.mastery, 0, 1);
  const difficultyFactor = 1 + (clamp(t.difficulty, 1, 5) - 3) * 0.1; // 0.8 … 1.2
  let learn = mastery >= 0.85 ? 0 : round5(t.estimatedMinutes * (1 - mastery) * difficultyFactor - learned);
  if (learn > 0) learn = Math.max(MIN_SLICE, learn);
  let practice = mastery >= 0.9 && !weak ? 0 : Math.max(MIN_SLICE, round5(t.estimatedMinutes * 0.25));
  if (weak) practice = Math.max(MIN_SLICE, round5(practice * 1.5));
  const revise = Math.max(10, round5(t.estimatedMinutes * 0.15));
  return { learn, practice, revise };
}

function leafTopics(topics: PlannerTopic[]): PlannerTopic[] {
  const parents = new Set(topics.map((t) => t.parentId).filter((p): p is string => !!p));
  return topics.filter((t) => !parents.has(t.id));
}

/** Prerequisites declared on parent topics apply to all their leaves (both directions). */
function expandEdges(topics: PlannerTopic[], leaves: PlannerTopic[], edges: Edge[]): Edge[] {
  const children = new Map<string, string[]>();
  for (const t of topics)
    if (t.parentId) children.set(t.parentId, [...(children.get(t.parentId) ?? []), t.id]);
  const leafSet = new Set(leaves.map((l) => l.id));
  const leavesUnder = (id: string): string[] => {
    if (leafSet.has(id)) return [id];
    const out: string[] = [];
    const stack = [...(children.get(id) ?? [])];
    while (stack.length) {
      const n = stack.pop()!;
      if (leafSet.has(n)) out.push(n);
      else stack.push(...(children.get(n) ?? []));
    }
    return out;
  };
  const seen = new Set<string>();
  const out: Edge[] = [];
  for (const e of edges) {
    for (const t of leavesUnder(e.topicId)) {
      for (const p of leavesUnder(e.prerequisiteId)) {
        const key = `${t}>${p}`;
        if (t === p || seen.has(key)) continue;
        seen.add(key);
        out.push({ topicId: t, prerequisiteId: p });
      }
    }
  }
  return out;
}

/** Day slots with remaining capacity, allocated strictly forward (keeps prerequisites in order). */
class Calendar {
  readonly dates: string[];
  readonly remaining: number[];
  constructor(start: string, end: string, weekdayMinutes: number[]) {
    const n = Math.max(0, diffDays(start, end));
    this.dates = Array.from({ length: n }, (_, i) => addDays(start, i));
    this.remaining = this.dates.map((d) => Math.max(0, Math.floor(weekdayMinutes[weekdayOf(d)] ?? 0)));
  }
  get total() {
    return this.remaining.reduce((a, b) => a + b, 0);
  }
  /**
   * Places `minutes` starting at day `from`, splitting across days in slices ≥ MIN_SLICE (the last
   * slice may be shorter only if the whole amount is shorter). Returns slices and the next day index;
   * `unplaced` > 0 when the calendar ran out before `until`.
   */
  place(minutes: number, from: number) {
    const slices: Array<{ day: number; minutes: number }> = [];
    let left = minutes;
    for (let day = Math.max(0, from); left > 0 && day < this.dates.length; day++) {
      const cap = this.remaining[day]!;
      if (cap < Math.min(MIN_SLICE, left)) continue;
      let chunk = Math.min(left, cap);
      // Never leave a remainder shorter than MIN_SLICE for the next day.
      const rest = left - chunk;
      if (rest > 0 && rest < MIN_SLICE && chunk - (MIN_SLICE - rest) >= MIN_SLICE) chunk -= MIN_SLICE - rest;
      slices.push({ day, minutes: chunk });
      this.remaining[day] = cap - chunk;
      left -= chunk;
    }
    return { slices, unplaced: left };
  }
}

function canonicalPriority(t: PlannerTopic, weightScale: number, weak: boolean): number {
  const w = (t.weight ?? weightScale) / (weightScale || 1);
  const difficulty = 0.8 + 0.1 * clamp(t.difficulty, 1, 5);
  return Math.round((w * (1.2 - clamp(t.mastery, 0, 1)) * difficulty + (weak ? 1 : 0)) * 1e6) / 1e6;
}

export function generatePlan(input: PlannerInput): PlanResult {
  const warnings: PlanWarning[] = [];
  const cal = new Calendar(input.startDate, input.targetDate, input.weekdayMinutes);
  const leaves = leafTopics(input.topics);
  const weak = new Set(input.weakTopicIds ?? []);
  const learned = input.learnedMinutes ?? {};
  const availableMinutes = cal.total;

  const empty = (feasibility: Feasibility): PlanResult => ({
    plannerVersion: PLANNER_VERSION,
    tasks: [],
    feasibility,
    requiredMinutes: 0,
    availableMinutes,
    scheduledMinutes: 0,
    unscheduledTopicIds: leaves.map((l) => l.id),
    warnings,
    revisionStartDate: null,
    summary: warnings.map((w) => w.message).join(" "),
  });

  if (leaves.length === 0) {
    warnings.push({ code: "NO_TOPICS", message: "Add syllabus topics before generating a plan." });
    return empty("INFEASIBLE");
  }
  if (cal.dates.length === 0) {
    warnings.push({
      code: "NO_STUDY_DAYS",
      message: "The exam date has been reached; there are no days left to schedule.",
    });
    return empty("INFEASIBLE");
  }
  if (availableMinutes === 0) {
    warnings.push({
      code: "NO_AVAILABILITY",
      message: "No study time is available before the exam. Set your weekly availability.",
    });
    return empty("INFEASIBLE");
  }

  // Priority: relative weight × remaining mastery gap × difficulty, plus a remediation boost.
  const provided = leaves.map((l) => l.weight).filter((w): w is number => w !== null && w > 0);
  const weightScale = provided.length ? provided.reduce((a, b) => a + b, 0) / provided.length : 1;
  const priority = new Map(leaves.map((l) => [l.id, canonicalPriority(l, weightScale, weak.has(l.id))]));

  let edges = expandEdges(input.topics, leaves, input.prerequisites);
  let order: string[];
  try {
    order = topologicalOrder(
      leaves.map((l) => l.id),
      edges,
      (id) => priority.get(id)!,
    );
  } catch {
    const cycle = findCycle(
      leaves.map((l) => l.id),
      edges,
    );
    warnings.push({
      code: "PREREQUISITE_CYCLE",
      message: "Some prerequisites form a cycle through parent topics and were ignored for ordering.",
      topicIds: cycle ?? undefined,
    });
    edges = [];
    order = topologicalOrder(
      leaves.map((l) => l.id),
      [],
      (id) => priority.get(id)!,
    );
  }
  const byId = new Map(leaves.map((l) => [l.id, l]));
  const work = new Map(leaves.map((l) => [l.id, topicWorkload(l, learned[l.id] ?? 0, weak.has(l.id))]));

  // Reserve the final days for revision (≈15% of the horizon, 1–7 days) when the horizon allows.
  const n = cal.dates.length;
  const revisionDays = n >= 4 ? clamp(Math.round(n * 0.15), 1, 7) : 0;
  const revisionStart = n - revisionDays;

  const raw: Array<Omit<PlannedTask, "position"> & { seq: number; day: number }> = [];
  let seq = 0;
  const emit = (
    day: number,
    kind: TaskKind,
    topicId: string | null,
    minutes: number,
    title: string,
    rationale: string,
  ) => raw.push({ day, date: cal.dates[day]!, kind, topicId, minutes, title, rationale, seq: seq++ });

  // Mock exam on the last study day, reserved before revision so it is not crowded out.
  let mockMinutes = 0;
  if (n >= 7) {
    const last = n - 1;
    const cap = cal.remaining[last]!;
    if (cap >= 60) {
      mockMinutes = Math.min(120, cap);
      cal.remaining[last] = cap - mockMinutes;
    }
  }

  const unscheduled = new Set<string>();
  const session = clamp(Math.round(input.sessionMinutes), MIN_SLICE, 240);
  let cursor = 0;
  for (const id of order) {
    const t = byId.get(id)!;
    const w = work.get(id)!;
    const blocked = edges.some((e) => e.topicId === id && unscheduled.has(e.prerequisiteId));
    if (blocked) {
      unscheduled.add(id);
      continue;
    }
    const why = weak.has(id)
      ? "Remediation: recent results show this topic needs work."
      : `Priority ${priority.get(id)!.toFixed(2)} (weight, mastery ${Math.round(t.mastery * 100)}%, difficulty ${t.difficulty}).`;
    const parts: Array<{ kind: TaskKind; minutes: number }> = [];
    for (let left = w.learn; left > 0; left -= session)
      parts.push({ kind: "LEARN", minutes: Math.min(session, left) });
    if (w.practice > 0) parts.push({ kind: "PRACTICE", minutes: w.practice });

    const placed: Array<{ kind: TaskKind; day: number; minutes: number }> = [];
    let ok = true;
    let c = cursor;
    // Snapshot to roll back a partially placed topic (all-or-nothing per topic).
    const snapshot = [...cal.remaining];
    for (const p of parts) {
      const r = cal.place(p.minutes, c);
      if (r.unplaced > 0) {
        ok = false;
        break;
      }
      for (const s of r.slices) placed.push({ kind: p.kind, day: s.day, minutes: s.minutes });
      c = r.slices.length ? r.slices[r.slices.length - 1]!.day : c;
    }
    if (!ok) {
      cal.remaining.splice(0, cal.remaining.length, ...snapshot);
      unscheduled.add(id);
      continue;
    }
    cursor = c;
    const learnCount = placed.filter((p) => p.kind === "LEARN").length;
    let learnIdx = 0;
    for (const p of placed) {
      if (p.kind === "LEARN") {
        learnIdx++;
        emit(
          p.day,
          "LEARN",
          id,
          p.minutes,
          learnCount > 1 ? `Learn: ${t.title} (${learnIdx}/${learnCount})` : `Learn: ${t.title}`,
          why,
        );
      } else {
        emit(
          p.day,
          "PRACTICE",
          id,
          p.minutes,
          `${weak.has(id) ? "Remedial practice" : "Practice"}: ${t.title}`,
          why,
        );
      }
    }
  }

  // Revision: weakest first, inside the revision window (or after learning when there is none).
  const reviseOrder = leaves
    .filter((l) => !unscheduled.has(l.id))
    .sort(
      (a, b) =>
        a.mastery - b.mastery ||
        priority.get(b.id)! - priority.get(a.id)! ||
        order.indexOf(a.id) - order.indexOf(b.id),
    );
  // Learning that spilled into the window pushes revision later.
  const reviseCursor = revisionDays > 0 ? Math.max(revisionStart, cursor) : cursor;
  let revisionShort = 0;
  for (const t of reviseOrder) {
    const minutes = work.get(t.id)!.revise;
    const r = cal.place(minutes, reviseCursor);
    if (r.unplaced > 0) {
      // Return partial slices; revision is skipped for this topic.
      for (const s of r.slices) cal.remaining[s.day]! += s.minutes;
      revisionShort += minutes;
      continue;
    }
    for (const s of r.slices)
      emit(
        s.day,
        "REVISE",
        t.id,
        s.minutes,
        `Revise: ${t.title}`,
        "Spaced revision before the exam, weakest topics first.",
      );
  }
  if (mockMinutes > 0) {
    emit(
      n - 1,
      "MOCK_EXAM",
      null,
      mockMinutes,
      "Mock exam (timed, all topics)",
      "Full rehearsal under exam conditions.",
    );
  }

  raw.sort((a, b) => a.day - b.day || a.seq - b.seq);
  const tasks: PlannedTask[] = raw.map(({ seq: _seq, day: _day, ...t }, i) => ({ ...t, position: i }));

  const requiredMinutes =
    [...work.values()].reduce((a, w) => a + w.learn + w.practice + w.revise, 0) + mockMinutes;
  const scheduledMinutes = tasks.reduce((a, t) => a + t.minutes, 0);
  const unscheduledTopicIds = leaves.filter((l) => unscheduled.has(l.id)).map((l) => l.id);

  let feasibility: Feasibility = "FEASIBLE";
  if (unscheduledTopicIds.length) {
    feasibility = "INFEASIBLE";
    warnings.push({
      code: "UNSCHEDULED_TOPICS",
      message: `${unscheduledTopicIds.length} topic(s) do not fit before the exam. Add study time, move the exam date or reduce scope.`,
      topicIds: unscheduledTopicIds,
    });
  } else if (revisionShort > 0) {
    feasibility = "TIGHT";
    warnings.push({
      code: "REVISION_INCOMPLETE",
      message: `Revision for some topics (${revisionShort} min) does not fit.`,
    });
  } else if (requiredMinutes > availableMinutes * 0.85) {
    feasibility = "TIGHT";
    warnings.push({
      code: "TIGHT_SCHEDULE",
      message: "The plan uses more than 85% of your available time; there is little slack.",
    });
  }

  const revisionStartDate = revisionDays > 0 ? cal.dates[revisionStart]! : null;
  const pct = availableMinutes ? Math.round((scheduledMinutes / availableMinutes) * 100) : 0;
  const summary = [
    `${leaves.length - unscheduledTopicIds.length} of ${leaves.length} topics scheduled across ${n} day(s).`,
    `${scheduledMinutes} of ${availableMinutes} available minutes used (${pct}%).`,
    revisionStartDate ? `Revision starts ${revisionStartDate}.` : "",
    feasibility === "FEASIBLE"
      ? "The plan is feasible."
      : feasibility === "TIGHT"
        ? "The plan is tight."
        : "The plan is not feasible as configured.",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    plannerVersion: PLANNER_VERSION,
    tasks,
    feasibility,
    requiredMinutes,
    availableMinutes,
    scheduledMinutes,
    unscheduledTopicIds,
    warnings,
    revisionStartDate,
    summary,
  };
}

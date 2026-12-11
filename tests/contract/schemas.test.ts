/**
 * Contract tests: the shared Zod schemas in src/contracts are the API's public input contract,
 * used by route handlers, the browser client and tests alike. These pin the behaviour clients
 * depend on — defaults, normalisation, limits and error messages — so a schema change that
 * would break callers fails here first.
 */
import { describe, expect, it } from "vitest";
import { DELETE_CONFIRMATION, deleteAccountInput, listAuditQuery } from "@/contracts/account";
import { generateAssessmentInput, submitAssessmentInput } from "@/contracts/assessments";
import { loginInput, PASSWORD_MIN, registerInput } from "@/contracts/auth";
import { postMessageInput } from "@/contracts/chat";
import { dateOnly, idParams, weekdayMinutes } from "@/contracts/common";
import { uploadMetaInput } from "@/contracts/documents";
import { createExamInput, updateExamInput } from "@/contracts/exams";
import {
  createNoteInput,
  frontmatterSchema,
  updateNoteInput,
  upsertMemoryInput,
  vaultSyncInput,
} from "@/contracts/notes";

const ID = "3f1c2b6e-8a4d-4c1e-9b7a-2d5e6f708192";

function messages(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((i) => i.message) ?? [];
}

describe("common", () => {
  it("accepts UUID params and rejects anything else", () => {
    expect(idParams.safeParse({ id: ID }).success).toBe(true);
    expect(messages(idParams.safeParse({ id: "123" }))).toContain("Invalid id");
  });

  it("accepts only YYYY-MM-DD calendar dates", () => {
    expect(dateOnly.safeParse("2027-06-01").success).toBe(true);
    expect(dateOnly.safeParse("2027-02-30").success).toBe(false);
    expect(dateOnly.safeParse("01/06/2027").success).toBe(false);
  });

  it("requires minutes for exactly 7 weekdays within a day", () => {
    expect(weekdayMinutes.safeParse([0, 60, 60, 60, 60, 60, 120]).success).toBe(true);
    expect(weekdayMinutes.safeParse([60, 60]).success).toBe(false);
    expect(weekdayMinutes.safeParse([0, 0, 0, 0, 0, 0, 1441]).success).toBe(false);
  });
});

describe("auth", () => {
  it("lower-cases emails on register and login", () => {
    const reg = registerInput.parse({
      email: "Ada@Example.COM",
      password: "x".repeat(PASSWORD_MIN),
      displayName: " Ada ",
    });
    expect(reg).toEqual({ email: "ada@example.com", password: "x".repeat(PASSWORD_MIN), displayName: "Ada" });
    expect(loginInput.parse({ email: "Ada@Example.COM", password: "p" }).email).toBe("ada@example.com");
  });

  it("enforces the minimum password length with an actionable message", () => {
    const r = registerInput.safeParse({ email: "a@b.co", password: "short", displayName: "A" });
    expect(messages(r)).toContain(`Password must be at least ${PASSWORD_MIN} characters`);
  });
});

describe("account", () => {
  it("requires the exact deletion phrase", () => {
    expect(deleteAccountInput.safeParse({ password: "p", confirmation: DELETE_CONFIRMATION }).success).toBe(
      true,
    );
    const r = deleteAccountInput.safeParse({ password: "p", confirmation: "delete my account" });
    expect(messages(r)).toContain(`Type "${DELETE_CONFIRMATION}" to confirm`);
  });

  it("coerces and bounds audit pagination", () => {
    expect(listAuditQuery.parse({})).toEqual({ limit: 50 });
    expect(listAuditQuery.parse({ limit: "25" }).limit).toBe(25);
    expect(listAuditQuery.safeParse({ limit: "500" }).success).toBe(false);
    expect(listAuditQuery.safeParse({ before: "yesterday" }).success).toBe(false);
  });
});

describe("exams", () => {
  it("fills defaults and trims names", () => {
    expect(createExamInput.parse({ name: "  Physics  ", targetDate: "2027-06-01" })).toEqual({
      name: "Physics",
      description: "",
      targetDate: "2027-06-01",
    });
  });

  it("requires an expected version and at least one change on update", () => {
    expect(updateExamInput.safeParse({ name: "X" }).success).toBe(false);
    expect(messages(updateExamInput.safeParse({ expectedVersion: 1 }))).toContain("No changes provided");
    expect(updateExamInput.safeParse({ expectedVersion: 1, status: "ARCHIVED" }).success).toBe(true);
    // An empty array clears custom weekday minutes.
    expect(updateExamInput.safeParse({ expectedVersion: 1, weekdayMinutes: [] }).success).toBe(true);
  });
});

describe("documents and chat", () => {
  it("defaults the upload kind to OTHER and rejects unknown kinds", () => {
    expect(uploadMetaInput.parse({})).toEqual({ kind: "OTHER" });
    expect(uploadMetaInput.safeParse({ kind: "VIDEO" }).success).toBe(false);
  });

  it("bounds chat messages", () => {
    expect(postMessageInput.parse({ content: "  hi  " }).content).toBe("hi");
    expect(postMessageInput.safeParse({ content: "   " }).success).toBe(false);
    expect(postMessageInput.safeParse({ content: "x".repeat(1001) }).success).toBe(false);
  });
});

describe("assessments", () => {
  it("generates deterministically by default", () => {
    expect(generateAssessmentInput.parse({ examId: ID })).toEqual({
      examId: ID,
      questionCount: 5,
      types: ["MCQ", "SHORT"],
      method: "deterministic",
    });
    expect(generateAssessmentInput.safeParse({ examId: ID, questionCount: 21 }).success).toBe(false);
  });

  it("defaults submissions to self-evaluation with empty responses", () => {
    const parsed = submitAssessmentInput.parse({
      expectedSubmissionCount: 0,
      answers: [{ questionId: ID, selectedOptionIndex: 2 }],
    });
    expect(parsed.evaluation).toBe("self");
    expect(parsed.answers[0]).toEqual({ questionId: ID, selectedOptionIndex: 2, response: "" });
  });
});

describe("notes, memory and vault", () => {
  it("validates front matter keys and size", () => {
    expect(frontmatterSchema.safeParse({ tags: ["a"], rating: 3, done: true }).success).toBe(true);
    // Zod 4 reports a bad record key as invalid_key, with the key as the path.
    const badKey = frontmatterSchema.safeParse({ "1bad": "x" });
    expect(badKey.error?.issues[0]).toMatchObject({ code: "invalid_key", path: ["1bad"] });
    const tooMany = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`k${i}`, "v"]));
    expect(messages(frontmatterSchema.safeParse(tooMany))).toContain("Too many front matter keys");
  });

  it("fills note defaults and requires a change on update", () => {
    expect(createNoteInput.parse({ title: " T " })).toEqual({ title: "T", body: "", frontmatter: {} });
    expect(messages(updateNoteInput.safeParse({ expectedVersion: 2 }))).toContain("No changes provided");
  });

  it("restricts memory keys to safe characters", () => {
    const ok = upsertMemoryInput.safeParse({
      category: memoryCategoryValue(),
      key: "study.time",
      value: "mornings",
    });
    expect(ok.success).toBe(true);
    const bad = upsertMemoryInput.safeParse({ category: memoryCategoryValue(), key: "<script>", value: "x" });
    expect(messages(bad)).toContain("Use letters, numbers, spaces, . _ : -");
  });

  it("defaults vault sync to no resolutions and accepts only known actions", () => {
    expect(vaultSyncInput.parse({})).toEqual({ resolutions: [] });
    expect(vaultSyncInput.safeParse({ resolutions: [{ path: "a.md", action: "delete" }] }).success).toBe(
      false,
    );
  });
});

function memoryCategoryValue() {
  return upsertMemoryInput.shape.category.options[0];
}

import { describe, expect, it } from "vitest";
import {
  addDays,
  dateRange,
  diffDays,
  isValidDateOnly,
  parseDateOnly,
  todayInTimeZone,
  weekdayOf,
  weekStart,
} from "@/server/domain/dates";
import { normalizeTitle, slugify } from "@/server/domain/text";
import { hashPassword, verifyPassword } from "@/server/auth/password";

describe("date-only helpers", () => {
  it("validates real calendar dates", () => {
    expect(isValidDateOnly("2028-02-29")).toBe(true);
    expect(isValidDateOnly("2026-02-29")).toBe(false);
    expect(isValidDateOnly("2026-13-01")).toBe(false);
    expect(() => parseDateOnly("31/12/2026")).toThrow(RangeError);
  });
  it("does arithmetic across month/year boundaries and DST", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(diffDays("2026-03-01", "2026-04-01")).toBe(31);
    expect(dateRange("2026-03-28", "2026-03-31")).toHaveLength(4);
    expect(weekdayOf("2026-11-29")).toBe(0); // Sunday
    expect(weekStart("2026-11-29")).toBe("2026-11-23");
  });
  it("computes 'today' in the learner's timezone", () => {
    const instant = new Date("2026-11-28T20:30:00Z");
    expect(todayInTimeZone("UTC", instant)).toBe("2026-11-28");
    expect(todayInTimeZone("Asia/Kolkata", instant)).toBe("2026-11-29");
    expect(todayInTimeZone("America/Los_Angeles", instant)).toBe("2026-11-28");
    expect(todayInTimeZone("Not/AZone", instant)).toBe("2026-11-28"); // falls back to UTC
  });
});

describe("text helpers", () => {
  it("normalises titles for uniqueness", () => {
    expect(normalizeTitle("  Newton's   LAWS. ")).toBe("newton's laws");
    expect(normalizeTitle("Ｆｕｌｌｗｉｄｔｈ")).toBe("fullwidth");
    expect(normalizeTitle("熱力学")).toBe("熱力学");
  });
  it("slugifies safely, keeping Unicode letters", () => {
    expect(slugify("Week 3: Thermo & Entropy!")).toBe("week-3-thermo-entropy");
    expect(slugify("../../etc/passwd")).toBe("etc-passwd");
    expect(slugify("熱力学 ノート")).toBe("熱力学-ノート");
    expect(slugify("***")).toBe("untitled");
  });
});

describe("password hashing", () => {
  it("hashes with a random salt and verifies", async () => {
    const h1 = await hashPassword("correct-horse-battery");
    const h2 = await hashPassword("correct-horse-battery");
    expect(h1).not.toBe(h2);
    expect(h1.startsWith("scrypt$32768$8$1$")).toBe(true);
    expect(await verifyPassword("correct-horse-battery", h1)).toBe(true);
    expect(await verifyPassword("wrong", h1)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

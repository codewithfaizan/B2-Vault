import { describe, expect, it } from "vitest";
import { anyTermsQuery } from "@/server/modules/retrieval/service";

describe("anyTermsQuery (question retrieval)", () => {
  it("joins distinct terms with OR so natural-language questions still match", () => {
    expect(anyTermsQuery("What does the second law say about entropy? Entropy!")).toBe(
      "what or does or the or second or law or say or about or entropy",
    );
  });

  it("strips websearch operators and punctuation so they cannot be injected", () => {
    expect(anyTermsQuery('"exact phrase" -excluded OR x')).toBe("exact or phrase or excluded");
  });

  it("keeps non-Latin scripts and caps the number of terms", () => {
    expect(anyTermsQuery("熱力学 エントロピー")).toBe("熱力学 or エントロピー");
    expect(anyTermsQuery(Array.from({ length: 50 }, (_, i) => `t${i}`).join(" ")).split(" or ")).toHaveLength(
      32,
    );
  });
});

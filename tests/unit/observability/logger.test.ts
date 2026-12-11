import { describe, expect, it } from "vitest";
import { createLogger, redact } from "@/server/observability/logger";

describe("logger redaction", () => {
  it("redacts secrets by key name", () => {
    const out = redact({
      apiKey: "AIza-secret",
      GEMINI_API_KEY: "AIza-secret",
      authorization: "Bearer x",
      sessionToken: "t",
      password: "p",
      nested: { serviceRoleKey: "s" },
    }) as Record<string, unknown>;
    expect(JSON.stringify(out)).not.toContain("AIza-secret");
    expect(out.password).toBe("[redacted]");
    expect((out.nested as Record<string, unknown>).serviceRoleKey).toBe("[redacted]");
  });

  it("replaces private learner content with a length marker", () => {
    const out = redact({ prompt: "my private essay", answer: "secret answer", text: "doc text" }) as Record<
      string,
      unknown
    >;
    expect(out.prompt).toBe("[redacted:16 chars]");
    expect(JSON.stringify(out)).not.toContain("secret answer");
  });

  it("truncates long strings and bounds depth", () => {
    const out = redact({ note: "x".repeat(2000) }) as Record<string, string>;
    expect(out.note!.length).toBeLessThan(600);
    let deep: Record<string, unknown> = {};
    const root = deep;
    for (let i = 0; i < 10; i++) {
      deep.next = {};
      deep = deep.next as Record<string, unknown>;
    }
    expect(JSON.stringify(redact(root))).toContain("[depth-limit]");
  });

  it("emits JSON lines, respects level, and redacts child bindings", () => {
    const lines: string[] = [];
    const log = createLogger({ requestId: "r1" }, { level: "info", sink: (l) => lines.push(l) });
    log.debug("hidden");
    log.child({ token: "abc" }).info("hello", { userId: "u1" });
    expect(lines).toHaveLength(1);
    const rec = JSON.parse(lines[0]!);
    expect(rec).toMatchObject({
      level: "info",
      msg: "hello",
      requestId: "r1",
      userId: "u1",
      token: "[redacted]",
    });
  });
});

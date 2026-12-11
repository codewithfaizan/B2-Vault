import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AGENT_TOOLS, invokeTool, type AgentTool, type ToolContext } from "@/server/agent/tools";
import type { Db } from "@/server/db/client";
import { logger } from "@/server/observability/logger";

function ctx(permissions: Array<"read" | "write">) {
  const create = vi.fn().mockResolvedValue({});
  const c: ToolContext = {
    db: { auditEvent: { create } } as unknown as Db,
    userId: "u1",
    log: logger,
    signal: new AbortController().signal,
    permissions: new Set(permissions),
    jobId: "j1",
  };
  return { c, create };
}

const echo: AgentTool<{ text: string }, { text: string }> = {
  name: "echo",
  description: "test",
  permission: "write",
  timeoutMs: 50,
  input: z.object({ text: z.string().max(5) }),
  output: z.object({ text: z.string() }),
  run: async (_c, i) => ({ text: i.text }),
};

describe("agent tool guardrails", () => {
  it("exposes only typed, bounded tools (no SQL, shell, network or filesystem tools)", () => {
    for (const t of AGENT_TOOLS) {
      expect(t.name).toMatch(/^[a-z_]+$/);
      expect(t.name).not.toMatch(/sql|shell|exec|fetch|http|file|fs/);
      expect(["read", "write"]).toContain(t.permission);
      expect(t.timeoutMs).toBeLessThanOrEqual(30_000);
    }
  });

  it("enforces permissions before running", async () => {
    const { c } = ctx(["read"]);
    await expect(invokeTool(echo, { text: "hi" }, c)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("validates input and output", async () => {
    const { c } = ctx(["write"]);
    await expect(invokeTool(echo, { text: "too long" }, c)).rejects.toBeInstanceOf(z.ZodError);
    const bad = { ...echo, run: async () => ({ nope: 1 }) as unknown as { text: string } };
    await expect(invokeTool(bad, { text: "hi" }, c)).rejects.toBeInstanceOf(z.ZodError);
  });

  it("times out slow tools and audits outcome without inputs or outputs", async () => {
    const { c, create } = ctx(["write"]);
    const slow = {
      ...echo,
      run: () => new Promise<{ text: string }>((r) => setTimeout(() => r({ text: "x" }), 500)),
    };
    await expect(invokeTool(slow, { text: "hi" }, c)).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(await invokeTool(echo, { text: "hey" }, c)).toEqual({ text: "hey" });
    const calls = create.mock.calls.map((a) => a[0].data);
    expect(calls.map((d) => [d.action, d.actorType, d.metadata.outcome])).toEqual([
      ["agent.tool.echo", "AGENT", "SERVICE_UNAVAILABLE"],
      ["agent.tool.echo", "AGENT", "ok"],
    ]);
    expect(JSON.stringify(calls)).not.toContain("hey");
  });
});

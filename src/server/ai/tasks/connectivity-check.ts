import { z } from "zod";
import type { AiTask } from "../types";

/** Tiny, non-personal request used by the "Test AI connection" button and the opt-in live test. */
export const connectivityCheckTask: AiTask<Record<string, never>, { ok: true; message: string }> = {
  operation: "ai.connectivity_check",
  promptVersion: "ai.connectivity_check@2026-11-28",
  input: z.object({}).strict() as unknown as z.ZodType<Record<string, never>>,
  output: z.object({ ok: z.literal(true), message: z.string().max(200) }),
  personalData: false,
  maxOutputTokens: 100,
  temperature: 0,
  system: "You are a health check. Respond with JSON only.",
  buildPrompt: () => 'Return {"ok": true, "message": "ready"}.',
  mock: () => ({ ok: true, message: "ready" }),
};

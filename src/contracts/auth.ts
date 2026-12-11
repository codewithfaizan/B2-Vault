import { z } from "zod";
import { trimmed } from "./common";

export const PASSWORD_MIN = 10;

export const registerInput = z.object({
  email: z
    .email({ error: "Enter a valid email address" })
    .max(254)
    .transform((e) => e.toLowerCase()),
  password: z
    .string()
    .min(PASSWORD_MIN, { error: `Password must be at least ${PASSWORD_MIN} characters` })
    .max(200),
  displayName: trimmed(1, 80),
});
export type RegisterInput = z.infer<typeof registerInput>;

export const loginInput = z.object({
  email: z
    .email()
    .max(254)
    .transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginInput>;

export interface MeDto {
  id: string;
  email: string;
  displayName: string;
  aiConsent: { accepted: boolean; version: string | null; acceptedAt: string | null };
}

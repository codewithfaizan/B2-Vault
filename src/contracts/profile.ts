import { z } from "zod";
import { weekdayMinutes } from "./common";

export const updateProfileInput = z
  .object({
    timezone: z.string().min(1).max(64).optional(),
    weekdayMinutes: weekdayMinutes.optional(),
    preferredSessionMinutes: z.number().int().min(10).max(480).optional(),
    goals: z.string().trim().max(2000).optional(),
    displayName: z.string().trim().min(1).max(80).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: "No changes provided" });
export type UpdateProfileInput = z.infer<typeof updateProfileInput>;

export interface ProfileDto {
  displayName: string;
  email: string;
  timezone: string;
  weekdayMinutes: number[];
  preferredSessionMinutes: number;
  goals: string;
}

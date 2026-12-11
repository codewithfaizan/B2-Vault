import { z } from "zod";

export const uuid = z.uuid({ error: "Invalid id" });
export const idParams = z.object({ id: uuid });
export type IdParams = z.infer<typeof idParams>;

/** Calendar date "YYYY-MM-DD". */
export const dateOnly = z.iso.date({ error: "Expected a date in YYYY-MM-DD format" });

export const weekdayMinutes = z
  .array(z.number().int().min(0).max(1440))
  .length(7, { error: "Provide minutes for all 7 weekdays (Sunday first)" });

export const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; requestId?: string };
}
export interface ApiSuccess<T> {
  data: T;
}

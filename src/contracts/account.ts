import { z } from "zod";

export const DELETE_CONFIRMATION = "DELETE MY ACCOUNT";

export const deleteAccountInput = z.object({
  password: z.string().min(1).max(200),
  confirmation: z.literal(DELETE_CONFIRMATION, { error: `Type "${DELETE_CONFIRMATION}" to confirm` }),
});
export type DeleteAccountInput = z.infer<typeof deleteAccountInput>;

export const listAuditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** ISO timestamp: return events strictly older than this (pagination). */
  before: z.iso.datetime().optional(),
});

export interface AuditEventDto {
  id: string;
  action: string;
  actorType: "USER" | "SYSTEM" | "AGENT";
  resourceType: string | null;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export const ACCOUNT_EXPORT_FORMAT = "paw-account-export/1";

import { z } from "zod";
import type { CitationDto } from "./ai";
import { trimmed, uuid } from "./common";

export const createThreadInput = z.object({
  examId: uuid.nullable().optional(),
  title: trimmed(1, 200).optional(),
});
export type CreateThreadInput = z.infer<typeof createThreadInput>;

export const updateThreadInput = z.object({ title: trimmed(1, 200) });

export const postMessageInput = z.object({
  content: trimmed(1, 1000),
  /** Restrict retrieval to one document (optional). */
  documentId: uuid.optional(),
});
export type PostMessageInput = z.infer<typeof postMessageInput>;

export interface ChatThreadDto {
  id: string;
  examId: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ChatMessageDto {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  status: "COMPLETE" | "INTERRUPTED" | "FAILED";
  citations: CitationDto[];
  grounding: "grounded" | "insufficient_context" | "unavailable" | null;
  /** For FAILED assistant messages: the controlled AI-unavailable code. */
  errorCode: string | null;
  createdAt: string;
}

export interface ChatThreadDetailDto extends ChatThreadDto {
  messages: ChatMessageDto[];
}

export interface PostMessageResultDto {
  userMessage: ChatMessageDto;
  assistantMessage: ChatMessageDto;
}

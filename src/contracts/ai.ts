import { z } from "zod";
import { uuid } from "./common";

/**
 * Versioned disclosure shown before any personal content is sent to Gemini.
 * Bump the version whenever the text changes materially — users must accept again.
 */
export const AI_CONSENT_VERSION = "2026-11-28";

export const AI_DISCLOSURE = {
  version: AI_CONSENT_VERSION,
  title: "Before using AI features",
  points: [
    "AI features send the text needed for the action you start (for example your question and matching excerpts from your documents) to Google's Gemini Developer API.",
    "This app uses the Gemini free tier only. Google may use content sent on the free tier to improve its products, and human reviewers may read it. Do not use AI features with confidential or sensitive material.",
    "Nothing is sent automatically. Content is only sent when you start an AI action, and documents are never sent in the background.",
    "Requests are made with storage disabled where the API allows it. The app keeps usage counts, not your prompts, in its logs.",
    "You can withdraw consent at any time in Settings. Non-AI features keep working without it.",
  ],
} as const;

export const aiConsentInput = z.object({
  version: z.literal(AI_CONSENT_VERSION, { error: "Please review the current disclosure" }),
});
export type AiConsentInput = z.infer<typeof aiConsentInput>;

/** Public AI state. `available` means a user-initiated AI action can be attempted now. */
export type AiState =
  "available" | "disabled" | "not_configured" | "policy_violation" | "quota_exhausted" | "rate_limited";

export interface AiStatusDto {
  state: AiState;
  available: boolean;
  provider: "gemini" | "mock" | null;
  model: string | null;
  billingMode: "free_only";
  message: string | null;
  consent: { required: boolean; accepted: boolean; version: string; acceptedAt: string | null };
  /** Rolling 24-hour window (conservative versus Google's daily reset). */
  usage: {
    userRequests24h: number;
    userDailyLimit: number;
    projectRequests24h: number;
    projectDailyLimit: number;
    userTokens24h: number;
  };
  /** When a provider-reported limit is cooling down, the earliest retry time. */
  retryAfter: string | null;
}

export const askInput = z.object({
  question: z.string().trim().min(3).max(1000),
  examId: uuid.optional(),
  documentId: uuid.optional(),
});
export type AskInput = z.infer<typeof askInput>;

export interface CitationDto {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  headingPath: string;
  pageStart: number | null;
  pageEnd: number | null;
  quote: string;
  /** True when the quote was found verbatim (ignoring case/whitespace) in the cited excerpt. */
  quoteVerified: boolean;
}

export interface AskResultDto {
  answer: string;
  /** "grounded": answered from your documents; "insufficient_context": the documents don't cover it. */
  grounding: "grounded" | "insufficient_context";
  citations: CitationDto[];
  aiRequestId: string | null;
  provider: "gemini" | "mock";
  model: string;
}

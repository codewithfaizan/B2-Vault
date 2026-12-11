import "server-only";
import type { CitationDto } from "@/contracts/ai";
import type {
  ChatMessageDto,
  ChatThreadDetailDto,
  ChatThreadDto,
  CreateThreadInput,
  PostMessageInput,
  PostMessageResultDto,
} from "@/contracts/chat";
import type { ChatMessage, ChatThread, Prisma } from "@/generated/prisma/client";
import { requireAiConsent, requireAiEnabled } from "@/server/ai/gateway";
import { getEnv } from "@/server/config/env";
import type { Db, DbOrTx } from "@/server/db/client";
import { AppError, isAppError, notFound } from "@/server/http/errors";
import type { Logger } from "@/server/observability/logger";
import { audit } from "@/server/modules/audit/service";
import { groundedAnswer, passagesAsCitations, retrieveForQuestion } from "@/server/modules/assistant/service";

const DEFAULT_TITLE = "New chat";
const HISTORY_MESSAGES = 6;
const MAX_MESSAGES_PER_THREAD = 400;

type Groundedness = {
  grounding?: ChatMessageDto["grounding"];
  errorCode?: string | null;
  citations?: number;
};

function toMessageDto(m: ChatMessage): ChatMessageDto {
  const g = (m.groundedness as Groundedness | null) ?? {};
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    status: m.status,
    citations: (m.citations as unknown as CitationDto[]) ?? [],
    grounding: g.grounding ?? null,
    errorCode: g.errorCode ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

function toThreadDto(t: ChatThread & { _count?: { messages: number } }): ChatThreadDto {
  return {
    id: t.id,
    examId: t.examId,
    title: t.title,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    messageCount: t._count?.messages ?? 0,
  };
}

async function requireThread(db: DbOrTx, userId: string, id: string) {
  const t = await db.chatThread.findFirst({
    where: { id, userId },
    include: { _count: { select: { messages: true } } },
  });
  if (!t) throw notFound("Chat thread");
  return t;
}

export async function createThread(
  db: DbOrTx,
  userId: string,
  input: CreateThreadInput,
): Promise<ChatThreadDto> {
  if (input.examId && !(await db.exam.count({ where: { id: input.examId, userId } }))) throw notFound("Exam");
  const t = await db.chatThread.create({
    data: { userId, examId: input.examId ?? null, title: input.title ?? DEFAULT_TITLE },
  });
  return toThreadDto(t);
}

export async function listThreads(db: DbOrTx, userId: string): Promise<ChatThreadDto[]> {
  const rows = await db.chatThread.findMany({
    where: { userId },
    include: { _count: { select: { messages: true } } },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  return rows.map(toThreadDto);
}

export async function getThread(db: DbOrTx, userId: string, id: string): Promise<ChatThreadDetailDto> {
  const t = await requireThread(db, userId, id);
  const messages = await db.chatMessage.findMany({ where: { threadId: id }, orderBy: { createdAt: "asc" } });
  return { ...toThreadDto(t), messages: messages.map(toMessageDto) };
}

export async function renameThread(
  db: DbOrTx,
  userId: string,
  id: string,
  title: string,
): Promise<ChatThreadDto> {
  await requireThread(db, userId, id);
  await db.chatThread.update({ where: { id }, data: { title } });
  return toThreadDto(await requireThread(db, userId, id));
}

export async function deleteThread(db: DbOrTx, userId: string, id: string): Promise<void> {
  const { count } = await db.chatThread.deleteMany({ where: { id, userId } });
  if (!count) throw notFound("Chat thread");
  await audit(db, { userId, action: "chat.thread.delete", resourceType: "ChatThread", resourceId: id });
}

/**
 * Posts a learner message and a grounded assistant reply (user-initiated, consent required).
 * When AI is unavailable (quota, rate limit, outage, disabled) the reply is stored as FAILED with
 * the most relevant passages from the learner's material, so the conversation keeps working
 * without AI and nothing is routed to another provider.
 */
export async function postMessage(
  db: Db,
  userId: string,
  threadId: string,
  input: PostMessageInput,
  opts: { signal?: AbortSignal; log?: Logger } = {},
): Promise<PostMessageResultDto> {
  const thread = await requireThread(db, userId, threadId);
  if (thread._count.messages >= MAX_MESSAGES_PER_THREAD) {
    throw new AppError("INVALID_STATE", "This conversation is full. Start a new chat to continue.");
  }
  await requireAiConsent(db, userId); // nothing is stored or sent without consent

  const previous = await db.chatMessage.findMany({
    where: { threadId, status: "COMPLETE" },
    orderBy: { createdAt: "desc" },
    take: HISTORY_MESSAGES,
  });
  previous.reverse();
  const history = previous.map((m) => ({
    role: m.role === "USER" ? ("user" as const) : ("assistant" as const),
    text: m.content.slice(0, 1500),
  }));
  const lastUserQuestion = [...previous].reverse().find((m) => m.role === "USER")?.content ?? "";

  const userMessage = await db.chatMessage.create({
    data: { threadId, userId, role: "USER", content: input.content },
  });
  if (thread.title === DEFAULT_TITLE) {
    await db.chatThread.update({ where: { id: threadId }, data: { title: input.content.slice(0, 60) } });
  } else {
    await db.chatThread.update({ where: { id: threadId }, data: { updatedAt: new Date() } });
  }

  const args = {
    question: input.content,
    retrievalQuery: `${input.content} ${lastUserQuestion}`.slice(0, 300),
    examId: thread.examId,
    documentId: input.documentId,
    history,
  };
  const chunks = await retrieveForQuestion(db, userId, args);

  let data: Prisma.ChatMessageUncheckedCreateInput;
  try {
    requireAiEnabled(getEnv());
    const r = await groundedAnswer(db, userId, args, chunks, opts);
    data = {
      threadId,
      userId,
      role: "ASSISTANT",
      content: r.answer,
      citations: r.citations as unknown as Prisma.InputJsonValue,
      status: "COMPLETE",
      groundedness: { grounding: r.grounding, citations: r.citations.length } as Prisma.InputJsonValue,
      aiRequestId: r.aiRequestId,
    };
  } catch (e) {
    if (!isAppError(e) || !e.code.startsWith("AI_") || e.code === "AI_CONSENT_REQUIRED") throw e;
    opts.log?.info("chat.ai_unavailable", { code: e.code });
    const passages = passagesAsCitations(chunks.slice(0, 3));
    data = {
      threadId,
      userId,
      role: "ASSISTANT",
      content: `${e.message} ${
        passages.length
          ? "Meanwhile, here are the most relevant passages from your material."
          : "No matching passages were found in your material."
      }`,
      citations: passages as unknown as Prisma.InputJsonValue,
      status: "FAILED",
      groundedness: {
        grounding: "unavailable",
        errorCode: e.code,
        citations: passages.length,
      } as Prisma.InputJsonValue,
    };
  }
  const assistantMessage = await db.chatMessage.create({ data });
  return { userMessage: toMessageDto(userMessage), assistantMessage: toMessageDto(assistantMessage) };
}

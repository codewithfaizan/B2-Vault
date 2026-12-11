import { createThreadInput } from "@/contracts/chat";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { createThread, listThreads } from "@/server/modules/chat/service";

export const GET = authedRoute({}, async ({ user }) => listThreads(getDb(), user.id));

export const POST = authedRoute({ body: createThreadInput, status: 201 }, async ({ user, body }) =>
  createThread(getDb(), user.id, body),
);

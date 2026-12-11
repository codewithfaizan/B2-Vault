import { postMessageInput } from "@/contracts/chat";
import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { postMessage } from "@/server/modules/chat/service";

/**
 * Ask a question in a thread. Returns the stored learner message and the grounded assistant
 * reply (or a FAILED reply with relevant passages when AI is unavailable).
 */
export const POST = authedRoute(
  { params: idParams, body: postMessageInput, status: 201 },
  async ({ user, params, body, request, log }) =>
    postMessage(getDb(), user.id, params.id, body, { signal: request.signal, log }),
);

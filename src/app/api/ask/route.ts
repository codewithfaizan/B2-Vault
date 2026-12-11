import { askInput } from "@/contracts/ai";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { ask } from "@/server/modules/assistant/service";

/** Grounded Q&A over the user's documents. Requires AI consent; sends only the question and top excerpts. */
export const POST = authedRoute({ body: askInput }, async ({ user, body, request, log }) =>
  ask(getDb(), user.id, body, { signal: request.signal, log }),
);

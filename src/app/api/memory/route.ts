import { listMemoryQuery, upsertMemoryInput } from "@/contracts/notes";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { listMemory, upsertMemory } from "@/server/modules/memory/service";

/** Everything the assistant remembers about the learner — always visible and editable. */
export const GET = authedRoute({ query: listMemoryQuery }, async ({ user, query }) =>
  listMemory(getDb(), user.id, query.category),
);

export const POST = authedRoute({ body: upsertMemoryInput }, async ({ user, body }) =>
  upsertMemory(getDb(), user.id, body, "USER"),
);

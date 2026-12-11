import { searchQuery } from "@/contracts/documents";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { searchChunks } from "@/server/modules/retrieval/service";

export const GET = authedRoute({ query: searchQuery }, async ({ user, query }) => {
  const { q, limit, ...filters } = query;
  return searchChunks(getDb(), user.id, q, filters, limit);
});

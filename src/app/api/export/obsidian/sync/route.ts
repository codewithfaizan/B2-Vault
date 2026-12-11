import { vaultSyncInput } from "@/contracts/notes";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { getVaultStatus, syncVault } from "@/server/modules/obsidian/service";

export const GET = authedRoute({}, async ({ user }) => getVaultStatus(getDb(), user.id));

/**
 * Writes the export into the configured local vault. Files edited in Obsidian are reported as
 * conflicts and left untouched unless the body carries an explicit resolution for that path.
 */
export const POST = authedRoute({ body: vaultSyncInput }, async ({ user, body }) =>
  syncVault(getDb(), user.id, body),
);

import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { exportAccount } from "@/server/modules/account/service";
import { getStorage } from "@/server/storage";

/** Downloads everything stored about the user: JSON data, original files and Markdown. */
export const GET = authedRoute({}, async ({ user }) => {
  const zip = await exportAccount(getDb(), getStorage(), user.id);
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(zip as BodyInit, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="study-workspace-account-${stamp}.zip"`,
      "Cache-Control": "no-store",
    },
  });
});

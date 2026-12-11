import { exportQuery } from "@/contracts/notes";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { exportZip } from "@/server/modules/obsidian/service";

/** Downloads notes, exam pages and roadmaps as an Obsidian-ready zip (YAML front matter + wikilinks). */
export const GET = authedRoute({ query: exportQuery }, async ({ user, query }) => {
  const zip = await exportZip(getDb(), user.id, query.examId);
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(zip as BodyInit, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="study-workspace-markdown-${stamp}.zip"`,
      "Cache-Control": "no-store",
    },
  });
});

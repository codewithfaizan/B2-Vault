import { idParams } from "@/contracts/common";
import { importSyllabusInput } from "@/contracts/planning";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { importSyllabus } from "@/server/modules/syllabus/extraction";

/** Commit a reviewed syllabus draft (idempotent: existing subjects/topics are reused). */
export const POST = authedRoute(
  { params: idParams, body: importSyllabusInput, status: 201 },
  async ({ user, params, body }) => importSyllabus(getDb(), user.id, params.id, body),
);

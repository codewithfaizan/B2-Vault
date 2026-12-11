import { idParams } from "@/contracts/common";
import { extractSyllabusInput } from "@/contracts/planning";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { previewSyllabus } from "@/server/modules/syllabus/extraction";

/** Preview a syllabus extracted from a processed document. Writes nothing. */
export const POST = authedRoute(
  { params: idParams, body: extractSyllabusInput },
  async ({ user, params, body, request, log }) =>
    previewSyllabus(getDb(), user.id, params.id, body, { signal: request.signal, log }),
);

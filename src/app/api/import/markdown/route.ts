import { z } from "zod";
import { uuid } from "@/contracts/common";
import { getEnv } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/http/errors";
import { authedRoute } from "@/server/http/route";
import { importMarkdown, MAX_IMPORT_TOTAL_BYTES } from "@/server/modules/obsidian/service";
import { getStorage } from "@/server/storage";

const meta = z.object({
  examId: uuid.optional(),
  asDocuments: z.enum(["true", "false"]).default("true"),
});

/**
 * Imports Markdown notes: one or more `.md` files and/or a zipped Obsidian vault in the `files`
 * field. Notes are created or updated idempotently; with `asDocuments` they are also indexed
 * for search and grounded answers.
 */
export const POST = authedRoute({}, async ({ request, user }) => {
  const limit = Math.max(getEnv().UPLOAD_MAX_BYTES, MAX_IMPORT_TOTAL_BYTES);
  if (Number(request.headers.get("content-length") ?? "0") > limit + 256 * 1024)
    throw new AppError("PAYLOAD_TOO_LARGE", `Imports are limited to ${Math.round(limit / 1024 / 1024)} MB`);
  if (!(request.headers.get("content-type") ?? "").includes("multipart/form-data"))
    throw new AppError("UNSUPPORTED_MEDIA_TYPE", "Upload files as multipart/form-data");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new AppError("VALIDATION_ERROR", "The upload could not be read");
  }
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (!files.length)
    throw new AppError("VALIDATION_ERROR", "Attach Markdown files or a zip in the 'files' field");
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v.length > 0 ? v : undefined;
  };
  const m = meta.parse({ examId: field("examId"), asDocuments: field("asDocuments") });
  const uploads = await Promise.all(
    files.map(async (f) => ({
      // Browsers send the relative path for folder uploads (webkitRelativePath) as the file name.
      path: f.name,
      bytes: new Uint8Array(await f.arrayBuffer()),
    })),
  );
  return importMarkdown(getDb(), getStorage(), user.id, uploads, {
    examId: m.examId,
    asDocuments: m.asDocuments === "true",
  });
});

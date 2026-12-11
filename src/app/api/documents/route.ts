import { listDocumentsQuery, uploadMetaInput } from "@/contracts/documents";
import { getEnv } from "@/server/config/env";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/http/errors";
import { authedRoute } from "@/server/http/route";
import { listDocuments, uploadDocument } from "@/server/modules/documents/service";
import { getStorage } from "@/server/storage";

export const GET = authedRoute({ query: listDocumentsQuery }, async ({ user, query }) =>
  listDocuments(getDb(), user.id, query),
);

export const POST = authedRoute({ status: 201 }, async ({ request, user }) => {
  const env = getEnv();
  // Reject oversized uploads before buffering the body.
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > env.UPLOAD_MAX_BYTES + 256 * 1024) {
    throw new AppError(
      "PAYLOAD_TOO_LARGE",
      `Files are limited to ${Math.round(env.UPLOAD_MAX_BYTES / 1024 / 1024)} MB`,
    );
  }
  if (!(request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    throw new AppError("UNSUPPORTED_MEDIA_TYPE", "Upload files as multipart/form-data");
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new AppError("VALIDATION_ERROR", "The upload could not be read");
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw new AppError("VALIDATION_ERROR", "Attach a file in the 'file' field");
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v.length > 0 ? v : undefined;
  };
  const meta = uploadMetaInput.parse({ kind: field("kind"), examId: field("examId"), title: field("title") });
  const bytes = new Uint8Array(await file.arrayBuffer());
  return uploadDocument(getDb(), getStorage(), user.id, { filename: file.name, bytes, ...meta });
});

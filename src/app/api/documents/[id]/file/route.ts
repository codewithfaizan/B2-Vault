import { z } from "zod";
import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/http/errors";
import { authedRoute } from "@/server/http/route";
import { requireDocument } from "@/server/modules/documents/service";
import { getStorage, StorageError } from "@/server/storage";

/**
 * Downloads the original file. Text formats are always attachments. PDFs may be shown inline
 * (citation navigation with #page=N) under a `sandbox` CSP so embedded scripts cannot run.
 */
export const GET = authedRoute(
  { params: idParams, query: z.object({ inline: z.enum(["0", "1"]).optional() }) },
  async ({ user, params, query }) => {
    const doc = await requireDocument(getDb(), user.id, params.id);
    let bytes: Uint8Array;
    try {
      bytes = await getStorage().get(doc.storageKey);
    } catch (e) {
      if (e instanceof StorageError && e.kind === "not_found")
        throw new AppError("NOT_FOUND", "The stored file is missing");
      throw new AppError("SERVICE_UNAVAILABLE", "File storage is unavailable");
    }
    const inline = query.inline === "1" && doc.mimeType === "application/pdf";
    const encoded = encodeURIComponent(doc.originalFilename);
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": doc.mimeType,
        "Content-Length": String(bytes.length),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encoded}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'; object-src 'self'",
        "Cache-Control": "private, no-store",
      },
    });
  },
);

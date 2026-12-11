import { createNoteInput, listNotesQuery } from "@/contracts/notes";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { createNote, listNotes } from "@/server/modules/notes/service";

export const GET = authedRoute({ query: listNotesQuery }, async ({ user, query }) =>
  listNotes(getDb(), user.id, query),
);

export const POST = authedRoute({ body: createNoteInput, status: 201 }, async ({ user, body }) =>
  createNote(getDb(), user.id, body),
);

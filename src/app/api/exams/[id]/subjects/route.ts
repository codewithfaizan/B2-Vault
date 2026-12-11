import { idParams } from "@/contracts/common";
import { createSubjectInput } from "@/contracts/syllabus";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { createSubject, getSyllabus } from "@/server/modules/syllabus/service";

export const GET = authedRoute({ params: idParams }, async ({ user, params }) => {
  const syllabus = await getSyllabus(getDb(), user.id, params.id);
  return syllabus.subjects.map(({ topics: _topics, ...s }) => s);
});

export const POST = authedRoute(
  { params: idParams, body: createSubjectInput, status: 201 },
  async ({ user, params, body }) => createSubject(getDb(), user.id, params.id, body),
);

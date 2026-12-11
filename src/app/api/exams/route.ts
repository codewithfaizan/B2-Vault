import { createExamInput, listExamsQuery } from "@/contracts/exams";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { createExam, listExams } from "@/server/modules/exams/service";

export const GET = authedRoute({ query: listExamsQuery }, async ({ user, query }) =>
  listExams(getDb(), user.id, query.status),
);

export const POST = authedRoute({ body: createExamInput, status: 201 }, async ({ user, body }) =>
  createExam(getDb(), user.id, body),
);

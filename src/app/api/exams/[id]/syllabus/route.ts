import { idParams } from "@/contracts/common";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { getSyllabus } from "@/server/modules/syllabus/service";

export const GET = authedRoute({ params: idParams }, async ({ user, params }) =>
  getSyllabus(getDb(), user.id, params.id),
);

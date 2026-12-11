import { updateProfileInput } from "@/contracts/profile";
import { getDb } from "@/server/db/client";
import { authedRoute } from "@/server/http/route";
import { getProfile, updateProfile } from "@/server/modules/profile/service";

export const GET = authedRoute({}, async ({ user }) => getProfile(getDb(), user.id));

export const PATCH = authedRoute({ body: updateProfileInput }, async ({ user, body }) =>
  updateProfile(getDb(), user.id, body),
);

import { toMeDto } from "@/server/auth/service";
import { authedRoute } from "@/server/http/route";

export const GET = authedRoute({}, async ({ user }) => toMeDto(user));

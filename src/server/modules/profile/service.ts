import type { ProfileDto, UpdateProfileInput } from "@/contracts/profile";
import type { Db } from "@/server/db/client";
import { isValidTimeZone } from "@/server/domain/dates";
import { AppError } from "@/server/http/errors";
import { audit } from "@/server/modules/audit/service";

export async function getProfile(db: Db, userId: string): Promise<ProfileDto> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { email: true, displayName: true, profile: true },
  });
  // Profiles are created at registration; recreate defensively if missing.
  const profile = user.profile ?? (await db.learnerProfile.create({ data: { userId } }));
  return {
    email: user.email,
    displayName: user.displayName,
    timezone: profile.timezone,
    weekdayMinutes: profile.weekdayMinutes,
    preferredSessionMinutes: profile.preferredSessionMinutes,
    goals: profile.goals,
  };
}

export async function updateProfile(db: Db, userId: string, input: UpdateProfileInput): Promise<ProfileDto> {
  if (input.timezone && !isValidTimeZone(input.timezone)) {
    throw new AppError("VALIDATION_ERROR", `Unknown timezone "${input.timezone}"`, [
      { path: "timezone", message: "Use an IANA timezone such as Asia/Kolkata or Europe/London" },
    ]);
  }
  await db.$transaction(async (tx) => {
    if (input.displayName)
      await tx.user.update({ where: { id: userId }, data: { displayName: input.displayName } });
    const { displayName: _ignored, ...profileFields } = input;
    if (Object.keys(profileFields).length) {
      await tx.learnerProfile.upsert({
        where: { userId },
        create: { userId, ...profileFields },
        update: profileFields,
      });
    }
    await audit(tx, {
      userId,
      action: "profile.update",
      resourceType: "User",
      resourceId: userId,
      metadata: { fields: Object.keys(input).sort() },
    });
  });
  return getProfile(db, userId);
}

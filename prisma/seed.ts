/**
 * `npm run db:seed` — demo data for local development (idempotent).
 * Guarded: only APP_ENV=local|test with a loopback database host.
 * Demo login: demo@example.com / demo-password-123
 */
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });

const { getEnv } = await import("@/server/config/env");
const { assertSafeToDestroyDatabase } = await import("@/server/config/safety");
const { getDb, disconnectDb } = await import("@/server/db/client");
const { hashPassword } = await import("@/server/auth/password");
const { normalizeTitle } = await import("@/server/domain/text");
const { addDays, parseDateOnly, todayInTimeZone } = await import("@/server/domain/dates");

const env = getEnv();
assertSafeToDestroyDatabase(env);
const db = getDb();

const email = "demo@example.com";
const existing = await db.user.findUnique({ where: { email } });
if (existing) {
  console.log(`Seed: ${email} already exists — nothing to do.`);
  await disconnectDb();
  process.exit(0);
}

const user = await db.user.create({
  data: {
    email,
    displayName: "Demo Learner",
    passwordHash: await hashPassword("demo-password-123"),
    profile: { create: { timezone: "UTC", weekdayMinutes: [90, 60, 60, 60, 60, 60, 120] } },
  },
});

const exam = await db.exam.create({
  data: {
    userId: user.id,
    name: "Physics Final",
    description: "Demo exam with mechanics and thermodynamics.",
    targetDate: parseDateOnly(addDays(todayInTimeZone("UTC"), 30)),
  },
});

const syllabus: Record<
  string,
  Array<{ title: string; minutes: number; difficulty: number; weight?: number }>
> = {
  Mechanics: [
    { title: "Kinematics", minutes: 120, difficulty: 2, weight: 10 },
    { title: "Newton's Laws", minutes: 150, difficulty: 3, weight: 15 },
    { title: "Work and Energy", minutes: 150, difficulty: 3, weight: 15 },
    { title: "Rotational Motion", minutes: 180, difficulty: 4, weight: 10 },
  ],
  Thermodynamics: [
    { title: "Temperature and Heat", minutes: 90, difficulty: 2, weight: 10 },
    { title: "First Law of Thermodynamics", minutes: 150, difficulty: 3, weight: 20 },
    { title: "Entropy and the Second Law", minutes: 180, difficulty: 4, weight: 20 },
  ],
};

const ids = new Map<string, string>();
let s = 0;
for (const [subjectName, topics] of Object.entries(syllabus)) {
  const subject = await db.subject.create({
    data: { userId: user.id, examId: exam.id, name: subjectName, position: s++ },
  });
  let p = 0;
  for (const t of topics) {
    const topic = await db.syllabusTopic.create({
      data: {
        userId: user.id,
        examId: exam.id,
        subjectId: subject.id,
        title: t.title,
        normalizedTitle: normalizeTitle(t.title),
        estimatedMinutes: t.minutes,
        difficulty: t.difficulty,
        officialWeight: t.weight ?? null,
        position: p++,
      },
    });
    ids.set(t.title, topic.id);
  }
}

const prereqs: Array<[string, string]> = [
  ["Newton's Laws", "Kinematics"],
  ["Work and Energy", "Newton's Laws"],
  ["Rotational Motion", "Newton's Laws"],
  ["First Law of Thermodynamics", "Temperature and Heat"],
  ["Entropy and the Second Law", "First Law of Thermodynamics"],
];
await db.topicPrerequisite.createMany({
  data: prereqs.map(([t, p]) => ({ topicId: ids.get(t)!, prerequisiteId: ids.get(p)!, userId: user.id })),
});

console.log(`Seeded ${email} / demo-password-123 with exam "${exam.name}" (${ids.size} topics).`);
await disconnectDb();

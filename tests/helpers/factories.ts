import { POST as registerRoute } from "@/app/api/auth/register/route";
import type { ExamDto } from "@/contracts/exams";
import type { SubjectDto, TopicDto } from "@/contracts/syllabus";
import { getDb } from "@/server/db/client";
import { createExam } from "@/server/modules/exams/service";
import { createSubject, createTopic } from "@/server/modules/syllabus/service";
import { call, cookieFrom, futureDate, uniqueEmail } from "./api";

export interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

/** Registers a user through the real API and returns its session cookie. */
export async function createTestUser(prefix = "user"): Promise<TestUser> {
  const email = uniqueEmail(prefix);
  const res = await call<{ data: { id: string } }>(registerRoute, {
    method: "POST",
    body: { email, password: "correct-horse-battery", displayName: prefix },
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.data.id, email, cookie: cookieFrom(res.setCookies) };
}

export async function createTestExam(
  userId: string,
  overrides: Partial<{ name: string; targetDate: string }> = {},
) {
  return createExam(getDb(), userId, {
    name: overrides.name ?? `Exam ${Math.random().toString(36).slice(2, 8)}`,
    description: "",
    targetDate: overrides.targetDate ?? futureDate(30),
  });
}

export async function createTestSyllabus(
  userId: string,
  exam: ExamDto,
  spec: Record<string, string[]> = { Mechanics: ["Kinematics", "Dynamics"], Thermo: ["Heat"] },
): Promise<{ subjects: SubjectDto[]; topics: Record<string, TopicDto> }> {
  const subjects: SubjectDto[] = [];
  const topics: Record<string, TopicDto> = {};
  for (const [name, titles] of Object.entries(spec)) {
    const subject = await createSubject(getDb(), userId, exam.id, { name });
    subjects.push(subject);
    for (const title of titles) topics[title] = await createTopic(getDb(), userId, subject.id, { title });
  }
  return { subjects, topics };
}

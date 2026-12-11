"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FieldError, fieldError, PageBody, PageHeader, Spinner } from "@/components/app/page";
import { WeekdayMinutesInput } from "@/components/features/weekday-minutes";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ExamDto } from "@/contracts/exams";
import { api, errorMessage } from "@/lib/api";

export function OnboardingView() {
  const router = useRouter();
  const [minutes, setMinutes] = useState([60, 90, 90, 90, 90, 90, 60]);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      await api("/api/profile", { method: "PATCH", body: { timezone, weekdayMinutes: minutes } });
      const exam = await api<ExamDto>("/api/exams", {
        body: {
          name: String(f.get("name") ?? ""),
          targetDate: String(f.get("targetDate") ?? ""),
          description: String(f.get("description") ?? ""),
        },
      });
      router.push(`/exams/${exam.id}?tab=syllabus`);
    } catch (err) {
      setError(err);
      setPending(false);
    }
  }

  return (
    <PageBody className="max-w-2xl">
      <PageHeader
        title="Set up your exam"
        description="Three quick things and you'll get a realistic day-by-day plan."
      />
      <form onSubmit={onSubmit} className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle>1. Your exam</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="name">Exam name</Label>
              <Input id="name" name="name" required maxLength={120} placeholder="e.g. Physics final" />
              <FieldError message={fieldError(error, "name")} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="targetDate">Exam date</Label>
              <Input id="targetDate" name="targetDate" type="date" required className="w-48" />
              <FieldError message={fieldError(error, "targetDate")} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="description">Notes (optional)</Label>
              <Input id="description" name="description" maxLength={2000} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>2. Your weekly availability</CardTitle>
            <CardDescription>
              Minutes you can study on each day. The planner never schedules more than this.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <WeekdayMinutesInput value={minutes} onChange={setMinutes} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>3. Next: your syllabus and material</CardTitle>
            <CardDescription>
              After this step you can type the syllabus, or upload it and extract topics automatically, then
              upload notes and textbooks.
            </CardDescription>
          </CardHeader>
        </Card>
        {error && !fieldError(error, "name") && !fieldError(error, "targetDate") ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(error)}</AlertDescription>
          </Alert>
        ) : null}
        <Button type="submit" disabled={pending} className="self-start">
          {pending ? <Spinner /> : null}
          Create exam
        </Button>
      </form>
    </PageBody>
  );
}

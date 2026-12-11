"use client";

import { useSearchParams } from "next/navigation";
import { PageBody, PageHeader } from "@/components/app/page";
import { AssessmentsPanel } from "@/components/features/assessments-panel";

export function AssessmentsView() {
  const examId = useSearchParams().get("examId") ?? undefined;
  return (
    <PageBody>
      <PageHeader
        title="Assessments"
        description="Practice quizzes update topic mastery, and weak results adapt your plan automatically."
      />
      <AssessmentsPanel key={examId ?? "all"} examId={examId} />
    </PageBody>
  );
}

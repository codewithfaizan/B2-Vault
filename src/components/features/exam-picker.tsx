"use client";

import { useEffect } from "react";
import { NativeSelect } from "@/components/ui/native-select";
import type { ExamDto } from "@/contracts/exams";
import { useApi } from "@/hooks/use-api";

/** Exam selector; selects the nearest active exam by default. */
export function ExamPicker({
  value,
  onChange,
  id = "exam",
  allowAll = false,
}: {
  value: string;
  onChange: (id: string) => void;
  id?: string;
  allowAll?: boolean;
}) {
  const { data: exams } = useApi<ExamDto[]>("/api/exams?status=ACTIVE");
  useEffect(() => {
    if (!value && !allowAll && exams?.length) onChange(exams[0]!.id);
  }, [exams, value, allowAll, onChange]);
  return (
    <NativeSelect
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={!exams}
      className="w-auto min-w-48"
    >
      {allowAll ? <option value="">All exams</option> : null}
      {!allowAll && !exams?.length ? <option value="">No active exams</option> : null}
      {exams?.map((e) => (
        <option key={e.id} value={e.id}>
          {e.name} ({e.daysRemaining} days)
        </option>
      ))}
    </NativeSelect>
  );
}

"use client";

import { Input } from "@/components/ui/input";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Minutes per weekday, Sunday first (matches the API). */
export function WeekdayMinutesInput({
  value,
  onChange,
}: {
  value: number[];
  onChange: (v: number[]) => void;
}) {
  return (
    <fieldset className="grid grid-cols-4 gap-3 sm:grid-cols-7">
      <legend className="sr-only">Minutes available per weekday</legend>
      {DAYS.map((d, i) => (
        <label key={d} className="flex flex-col gap-1 text-xs font-medium">
          {d}
          <Input
            type="number"
            min={0}
            max={1440}
            step={15}
            inputMode="numeric"
            value={value[i] ?? 0}
            onChange={(e) => {
              const next = [...value];
              next[i] = Math.max(0, Math.min(1440, Number(e.target.value) || 0));
              onChange(next);
            }}
          />
        </label>
      ))}
      <p className="col-span-full text-xs text-muted-foreground">
        Total: {value.reduce((a, b) => a + b, 0)} minutes per week
      </p>
    </fieldset>
  );
}

import { Progress } from "@/components/ui/progress";

export function MasteryBar({ value, label }: { value: number; label?: string }) {
  const pct = Math.round(value * 100);
  return (
    <div className="flex items-center gap-2">
      <Progress value={pct} aria-label={label ? `${label} mastery` : "Mastery"} className="h-1.5" />
      <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">{pct}%</span>
    </div>
  );
}

import { describeRecurrence, recurrenceSpecSchema } from "@artemis/domain/recurrence";

const WEEKDAY_LABELS: Record<string, string> = {
  MON: "Monday",
  TUE: "Tuesday",
  WED: "Wednesday",
  THU: "Thursday",
  FRI: "Friday",
  SAT: "Saturday",
  SUN: "Sunday",
};

/** Q02: plain-language schedule for a series, new spec or legacy rule. */
export function seriesScheduleLabel(series: { recurrenceRule: string; recurrenceSpec?: unknown }): string {
  if (series.recurrenceSpec) {
    const parsed = recurrenceSpecSchema.safeParse(series.recurrenceSpec);
    return parsed.success ? describeRecurrence(parsed.data) : "Schedule needs fixing";
  }
  const [, day, interval] = series.recurrenceRule.split(":");
  const name = WEEKDAY_LABELS[day ?? ""] ?? day ?? series.recurrenceRule;
  return interval === "2" ? `Every 2 weeks on ${name}` : `Every ${name}`;
}

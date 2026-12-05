import { z } from "zod";

// Q02: versioned recurrence for event series. A spec is pure calendar data in
// one anchored time zone: which local dates are slots. Times of day come from
// the series template, so DST never moves an occurrence's wall-clock time.
//
// Rules worth knowing:
// - Slots are local dates ("YYYY-MM-DD"), the same keys series occurrences
//   already use, so a slot keeps its identity when the event is moved or
//   cancelled, and skipped slots are never generated.
// - Monthly "day 31" only matches months that have a 31st (use day -1 for the
//   last day). "5th Friday" only matches months that have one. A yearly series
//   started on Feb 29 only lands on leap years.
// - count counts pattern slots including skipped dates, so adding a skip date
//   never extends the series. Alternating programs rotate by the same slot
//   number, so week A / week B stays aligned when a week is skipped.
// - The legacy "WEEKLY:FRI[:2]" strings keep working through legacySpec().

export const RECURRENCE_WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;
export type RecurrenceWeekday = (typeof RECURRENCE_WEEKDAYS)[number];

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

function validTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const recurrenceSpecSchema = z
  .object({
    v: z.literal(1),
    freq: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]),
    interval: z.number().int().min(1).max(52),
    startDate: dateKey,
    timezone: z.string().min(1).refine(validTimeZone, "Unknown time zone"),
    weekdays: z.array(z.enum(RECURRENCE_WEEKDAYS)).min(1).max(7).optional(),
    monthly: z
      .discriminatedUnion("mode", [
        z.object({ mode: z.literal("DAY"), day: z.number().int().min(-1).max(31).refine((d) => d !== 0) }),
        z.object({
          mode: z.literal("NTH"),
          nth: z.number().int().min(-1).max(5).refine((n) => n !== 0),
          weekday: z.enum(RECURRENCE_WEEKDAYS),
        }),
      ])
      .optional(),
    skipDates: z.array(dateKey).max(366).default([]),
    until: dateKey.optional(),
    count: z.number().int().min(1).max(1000).optional(),
    programs: z
      .array(z.object({ title: z.string().trim().min(1).max(120), gameSystem: z.string().trim().min(1).max(80).optional() }))
      .max(8)
      .default([]),
  })
  .superRefine((s, ctx) => {
    if (s.freq === "WEEKLY" && !s.weekdays?.length) ctx.addIssue({ code: "custom", message: "Pick at least one weekday." });
    if (s.freq === "MONTHLY" && !s.monthly) ctx.addIssue({ code: "custom", message: "Pick a day of the month." });
    if (s.until && s.until < s.startDate) ctx.addIssue({ code: "custom", message: "The end date is before the start date." });
  });

export type RecurrenceSpec = z.infer<typeof recurrenceSpecSchema>;

// ─── Calendar math on whole days (no time zone involved) ──────────────────

const DAY = 86_400_000;

function toDays(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / DAY;
}

function toKey(days: number): string {
  return new Date(days * DAY).toISOString().slice(0, 10);
}

function parts(days: number) {
  const date = new Date(days * DAY);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday: date.getUTCDay() };
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Monday on or before the given day. */
function weekStart(days: number) {
  const wd = parts(days).weekday; // 0 = Sunday
  return days - ((wd + 6) % 7);
}

function matchesPattern(spec: RecurrenceSpec, startDays: number, days: number): boolean {
  if (days < startDays) return false;
  const p = parts(days);
  const s = parts(startDays);
  switch (spec.freq) {
    case "DAILY":
      return (days - startDays) % spec.interval === 0;
    case "WEEKLY": {
      if (!spec.weekdays!.includes(RECURRENCE_WEEKDAYS[p.weekday])) return false;
      return ((weekStart(days) - weekStart(startDays)) / 7) % spec.interval === 0;
    }
    case "MONTHLY": {
      const months = (p.year - s.year) * 12 + (p.month - s.month);
      if (months % spec.interval !== 0) return false;
      const m = spec.monthly!;
      if (m.mode === "DAY") {
        return m.day === -1 ? p.day === daysInMonth(p.year, p.month) : p.day === m.day;
      }
      if (RECURRENCE_WEEKDAYS[p.weekday] !== m.weekday) return false;
      if (m.nth === -1) return p.day + 7 > daysInMonth(p.year, p.month);
      return Math.ceil(p.day / 7) === m.nth;
    }
    case "YEARLY":
      return (p.year - s.year) % spec.interval === 0 && p.month === s.month && p.day === s.day;
  }
}

export type RecurrenceSlot = {
  /** Local date of the slot: the occurrence key. */
  key: string;
  /** 0-based slot number in the pattern, counting skipped dates. */
  ordinal: number;
  program: { title: string; gameSystem?: string } | null;
};

// Scans at most this far past the start. Twenty years of days is a few
// thousand cheap checks.
const MAX_SCAN_DAYS = 366 * 20;

/**
 * The next `limit` slots strictly after `afterKey` (or from the start when
 * null), leaving out skipped dates and stopping at until/count.
 */
export function nextSlots(spec: RecurrenceSpec, afterKey: string | null, limit: number): RecurrenceSlot[] {
  const start = toDays(spec.startDate);
  const after = afterKey ? toDays(afterKey) : start - 1;
  const until = spec.until ? toDays(spec.until) : Number.POSITIVE_INFINITY;
  const skips = new Set(spec.skipDates);
  const out: RecurrenceSlot[] = [];
  let ordinal = -1;
  for (let d = start; d <= start + MAX_SCAN_DAYS && d <= until && out.length < limit; d++) {
    if (!matchesPattern(spec, start, d)) continue;
    ordinal++;
    if (spec.count !== undefined && ordinal >= spec.count) break;
    if (d <= after) continue;
    const key = toKey(d);
    if (skips.has(key)) continue;
    const program = spec.programs.length ? spec.programs[ordinal % spec.programs.length] : null;
    out.push({ key, ordinal, program });
  }
  return out;
}

/** Whether a local date is a (non-skipped) slot of this spec. */
export function isSlot(spec: RecurrenceSpec, key: string): boolean {
  const before = toKey(toDays(key) - 1);
  return nextSlots(spec, before, 1)[0]?.key === key;
}

/** Adapter for the original "WEEKLY:<DAY>" / "WEEKLY:<DAY>:2" rules. */
export function legacySpec(rule: string, anchorKey: string, timezone: string): RecurrenceSpec {
  const match = /^WEEKLY:(MON|TUE|WED|THU|FRI|SAT|SUN)(?::([12]))?$/.exec(rule);
  if (!match) throw new Error(`Invalid recurrenceRule: ${rule}`);
  return recurrenceSpecSchema.parse({
    v: 1,
    freq: "WEEKLY",
    interval: match[2] === "2" ? 2 : 1,
    weekdays: [match[1]],
    startDate: anchorKey,
    timezone,
  });
}

const DAY_NAMES: Record<RecurrenceWeekday, string> = {
  SUN: "Sunday",
  MON: "Monday",
  TUE: "Tuesday",
  WED: "Wednesday",
  THU: "Thursday",
  FRI: "Friday",
  SAT: "Saturday",
};
const NTH = { 1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", [-1]: "last" } as Record<number, string>;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function list(items: string[]) {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function ordinalDay(n: number) {
  const suffix = n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th";
  return `${n}${suffix}`;
}

/** Plain-language summary, e.g. "Every 2 weeks on Monday and Thursday". */
export function describeRecurrence(spec: RecurrenceSpec): string {
  const every = (unit: string) => (spec.interval === 1 ? `Every ${unit}` : `Every ${spec.interval} ${unit}s`);
  let text: string;
  switch (spec.freq) {
    case "DAILY":
      text = spec.interval === 1 ? "Every day" : every("day");
      break;
    case "WEEKLY": {
      const days = RECURRENCE_WEEKDAYS.filter((d) => spec.weekdays!.includes(d)).map((d) => DAY_NAMES[d]);
      text = `${spec.interval === 1 ? "Every week" : every("week")} on ${list(days)}`;
      break;
    }
    case "MONTHLY": {
      const m = spec.monthly!;
      const on = m.mode === "DAY" ? (m.day === -1 ? "the last day" : `the ${ordinalDay(m.day)}`) : `the ${NTH[m.nth]} ${DAY_NAMES[m.weekday]}`;
      text = `${spec.interval === 1 ? "Every month" : every("month")} on ${on}`;
      break;
    }
    case "YEARLY": {
      const p = parts(toDays(spec.startDate));
      text = `${spec.interval === 1 ? "Every year" : every("year")} on ${MONTHS[p.month - 1]} ${p.day}`;
      break;
    }
  }
  if (spec.until) text += `, until ${spec.until}`;
  if (spec.count) text += `, ${spec.count} times`;
  if (spec.skipDates.length) text += `, skipping ${spec.skipDates.length} date${spec.skipDates.length === 1 ? "" : "s"}`;
  if (spec.programs.length > 1) text += `, rotating ${list(spec.programs.map((p) => p.title))}`;
  return text;
}

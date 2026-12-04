// P03: natural-language event times ("fri 6pm", "next saturday 1pm for 4h").
// chrono-node only reads date/time components; converting the wall clock to
// an instant happens here, in the event's IANA zone, never the process zone.

import * as chrono from "chrono-node";
import { EventDateTimeInputError } from "./index.js";

export const EVENT_DURATION_LIMITS = { minMinutes: 30, maxMinutes: 12 * 60, defaultMinutes: 240 } as const;

export type NaturalEventTime = {
  startAt: Date;
  endAt: Date;
  timeZone: string;
  durationMinutes: number;
  // The part of the input that was understood as the date/time.
  matchedText: string;
  // Wall clock in the event zone, for filling structured form fields.
  local: { date: string; startTime: string; endTime: string };
};

type WallClock = { year: number; month: number; day: number; hour: number; minute: number };

const DURATION = /\bfor\s+(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\b/i;

export function parseNaturalEventTime(input: {
  text: string;
  now: Date;
  timeZone: string;
  defaultDurationMinutes?: number;
}): NaturalEventTime {
  const { now, timeZone } = input;
  const raw = input.text.trim();
  if (!raw) throw new EventDateTimeInputError("Describe when the event is, like \"fri 6pm\".");
  if (raw.length > 200) throw new EventDateTimeInputError("That description is too long.");
  assertTimeZone(timeZone);

  // "for 4h" is read here; chrono would treat it as a time of day.
  const durationMatch = DURATION.exec(raw);
  const text = durationMatch ? (raw.slice(0, durationMatch.index) + raw.slice(durationMatch.index + durationMatch[0].length)).trim() : raw;
  const explicitDuration = durationMatch ? durationMinutesFrom(durationMatch[1], durationMatch[2]) : null;

  const reference = { instant: now, timezone: offsetMinutes(now, timeZone) };
  const results = chrono.parse(text, reference, { forwardDate: true });
  if (results.length === 0) {
    throw new EventDateTimeInputError("Artemis couldn't find a date and time in that. Try \"fri 6pm\" or \"dec 12 6-10pm\".");
  }
  if (results.length > 1) {
    throw new EventDateTimeInputError(
      `That has more than one date or time (${results.map((r) => `"${r.text}"`).join(", ")}). Give one start.`,
    );
  }
  const [result] = results;
  const start = result.start;

  if (!start.isCertain("hour")) throw new EventDateTimeInputError("Include a start time, like \"sat 1pm\".");
  if (!start.isCertain("day") && !start.isCertain("weekday")) {
    throw new EventDateTimeInputError("Include a day, like \"sat 1pm\" or \"dec 12 6pm\".");
  }

  const startWall = wallClock(start);
  const startAt = wallClockToInstant(startWall, timeZone);
  assertMatchingZone(start, startAt, timeZone);
  if (startAt.getTime() <= now.getTime()) {
    throw new EventDateTimeInputError("That start time has already passed.");
  }

  let endAt: Date;
  if (result.end && result.end.isCertain("hour")) {
    if (explicitDuration !== null) {
      throw new EventDateTimeInputError("Give either an end time or a length (\"for 4h\"), not both.");
    }
    const endComponents = result.end;
    const sameDay = !endComponents.isCertain("day") && !endComponents.isCertain("weekday");
    const endWall = sameDay
      ? { ...startWall, hour: endComponents.get("hour") ?? 0, minute: endComponents.get("minute") ?? 0 }
      : wallClock(endComponents);
    endAt = wallClockToInstant(endWall, timeZone);
    // "11pm-2am" ends the next day.
    if (endAt <= startAt) endAt = wallClockToInstant(addDays(endWall, 1), timeZone);
  } else {
    const minutes = explicitDuration ?? input.defaultDurationMinutes ?? EVENT_DURATION_LIMITS.defaultMinutes;
    endAt = new Date(startAt.getTime() + minutes * 60_000);
  }

  const durationMinutes = Math.round((endAt.getTime() - startAt.getTime()) / 60_000);
  if (durationMinutes < EVENT_DURATION_LIMITS.minMinutes || durationMinutes > EVENT_DURATION_LIMITS.maxMinutes) {
    throw new EventDateTimeInputError(
      `Events must last between ${EVENT_DURATION_LIMITS.minMinutes} minutes and ${EVENT_DURATION_LIMITS.maxMinutes / 60} hours.`,
    );
  }

  const endLocal = wallClockOf(endAt, timeZone);
  return {
    startAt,
    endAt,
    timeZone,
    durationMinutes,
    matchedText: [result.text, durationMatch?.[0]].filter(Boolean).join(" "),
    local: {
      date: `${startWall.year}-${pad(startWall.month)}-${pad(startWall.day)}`,
      startTime: `${pad(startWall.hour)}:${pad(startWall.minute)}`,
      endTime: `${pad(endLocal.hour)}:${pad(endLocal.minute)}`,
    },
  };
}

// Plain-language confirmation line, e.g.
// "Sat, Dec 12, 2026, 1:00 PM – 5:00 PM America/New_York (4 hours)".
export function describeEventTime(time: Pick<NaturalEventTime, "startAt" | "endAt" | "timeZone" | "durationMinutes">) {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: time.timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(time.startAt);
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: time.timeZone, hour: "numeric", minute: "2-digit" });
  const hours = time.durationMinutes / 60;
  const length = Number.isInteger(hours) ? `${hours} hour${hours === 1 ? "" : "s"}` : `${time.durationMinutes} minutes`;
  const nextDay = wallClockOf(time.endAt, time.timeZone).day !== wallClockOf(time.startAt, time.timeZone).day;
  return `${day}, ${clock.format(time.startAt)} – ${clock.format(time.endAt)}${nextDay ? " (next day)" : ""} ${time.timeZone} (${length})`;
}

// ─── helpers ────────────────────────────────────────────────────────────────

function durationMinutesFrom(amount: string, unit: string) {
  const value = Number(amount);
  return Math.round(unit.toLowerCase().startsWith("m") ? value : value * 60);
}

function wallClock(components: chrono.ParsedComponents): WallClock {
  return {
    year: components.get("year") ?? 0,
    month: components.get("month") ?? 0,
    day: components.get("day") ?? 0,
    hour: components.get("hour") ?? 0,
    minute: components.get("minute") ?? 0,
  };
}

function addDays(wall: WallClock, days: number): WallClock {
  const d = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + days));
  return { ...wall, year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function assertTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new EventDateTimeInputError(`"${timeZone}" is not a valid timezone.`);
  }
}

function wallClockOf(date: Date, timeZone: string): WallClock {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

// Minutes east of UTC for the zone at an instant.
function offsetMinutes(at: Date, timeZone: string) {
  const w = wallClockOf(at, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  return Math.round((asUtc - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
}

// Wall clock to instant, refusing times that don't exist (spring-forward gap)
// or happen twice (fall-back repeat) in the zone.
export function wallClockToInstant(wall: WallClock, timeZone: string): Date {
  const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const candidates = new Set<number>();
  for (const probe of [naive - 36 * 3600_000, naive + 36 * 3600_000]) {
    const candidate = naive - offsetMinutes(new Date(probe), timeZone) * 60_000;
    const check = wallClockOf(new Date(candidate), timeZone);
    if (
      check.year === wall.year &&
      check.month === wall.month &&
      check.day === wall.day &&
      check.hour === wall.hour &&
      check.minute === wall.minute
    ) {
      candidates.add(candidate);
    }
  }
  if (candidates.size === 0) {
    throw new EventDateTimeInputError(
      "That time doesn't exist in this timezone because the clocks change then. Pick another time.",
    );
  }
  if (candidates.size > 1) {
    throw new EventDateTimeInputError(
      "That time happens twice in this timezone because the clocks change then. Pick another time.",
    );
  }
  return new Date([...candidates][0]);
}

// A time written with its own zone ("6pm EST") must agree with the event zone.
function assertMatchingZone(components: chrono.ParsedComponents, startAt: Date, timeZone: string) {
  if (!components.isCertain("timezoneOffset")) return;
  const written = components.get("timezoneOffset");
  if (written !== null && written !== offsetMinutes(startAt, timeZone)) {
    throw new EventDateTimeInputError(
      `That time names a different timezone than this server's (${timeZone}). Leave the timezone out.`,
    );
  }
}

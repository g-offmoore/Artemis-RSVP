"use client";

import { useMemo, useState } from "react";
import {
  RECURRENCE_WEEKDAYS,
  describeRecurrence,
  nextSlots,
  recurrenceSpecSchema,
  type RecurrenceSpec,
  type RecurrenceWeekday,
} from "@artemis/domain/recurrence";

// Q02: build a recurrence spec with a live preview of the next dates. The
// spec goes in a hidden "recurrenceSpec" field as JSON. The preview uses the
// same code the server uses to generate occurrences.

const DAY_LABEL: Record<RecurrenceWeekday, string> = {
  SUN: "Sun",
  MON: "Mon",
  TUE: "Tue",
  WED: "Wed",
  THU: "Thu",
  FRI: "Fri",
  SAT: "Sat",
};
const NTH_OPTIONS = [
  { value: 1, label: "first" },
  { value: 2, label: "second" },
  { value: 3, label: "third" },
  { value: 4, label: "fourth" },
  { value: 5, label: "fifth" },
  { value: -1, label: "last" },
];

function todayIn(tz: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

// "2026-12-11" as "Fri, Dec 11". Date-only keys, so format in UTC.
function dayLabel(key: string) {
  const d = new Date(`${key}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return key;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(d);
}

function lines(text: string) {
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
}

export function RecurrenceBuilder({ timezone, initial }: { timezone: string; initial?: RecurrenceSpec | null }) {
  const [freq, setFreq] = useState<RecurrenceSpec["freq"]>(initial?.freq ?? "WEEKLY");
  const [interval, setIntervalCount] = useState(initial?.interval ?? 1);
  const [startDate, setStartDate] = useState(initial?.startDate ?? todayIn(timezone));
  const [weekdays, setWeekdays] = useState<RecurrenceWeekday[]>(initial?.weekdays ?? ["FRI"]);
  const [monthMode, setMonthMode] = useState<"DAY" | "NTH">(initial?.monthly?.mode ?? "NTH");
  const [monthDay, setMonthDay] = useState(initial?.monthly?.mode === "DAY" ? initial.monthly.day : 1);
  const [nth, setNth] = useState(initial?.monthly?.mode === "NTH" ? initial.monthly.nth : 1);
  const [nthDay, setNthDay] = useState<RecurrenceWeekday>(initial?.monthly?.mode === "NTH" ? initial.monthly.weekday : "FRI");
  const [endMode, setEndMode] = useState<"NEVER" | "UNTIL" | "COUNT">(initial?.until ? "UNTIL" : initial?.count ? "COUNT" : "NEVER");
  const [until, setUntil] = useState(initial?.until ?? "");
  const [count, setCount] = useState(initial?.count ?? 10);
  const [skips, setSkips] = useState((initial?.skipDates ?? []).join("\n"));
  const [programs, setPrograms] = useState(
    (initial?.programs ?? []).map((p) => (p.gameSystem ? `${p.title} | ${p.gameSystem}` : p.title)).join("\n"),
  );

  const result = useMemo(() => {
    const raw = {
      v: 1,
      freq,
      interval,
      startDate,
      timezone,
      ...(freq === "WEEKLY" ? { weekdays } : {}),
      ...(freq === "MONTHLY"
        ? { monthly: monthMode === "DAY" ? { mode: "DAY", day: monthDay } : { mode: "NTH", nth, weekday: nthDay } }
        : {}),
      skipDates: lines(skips),
      ...(endMode === "UNTIL" && until ? { until } : {}),
      ...(endMode === "COUNT" ? { count } : {}),
      programs: lines(programs).map((l) => {
        const [title, gameSystem] = l.split("|").map((x) => x.trim());
        return gameSystem ? { title, gameSystem } : { title };
      }),
    };
    const parsed = recurrenceSpecSchema.safeParse(raw);
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the schedule." };
    const spec = parsed.data;
    return { spec, summary: describeRecurrence(spec), slots: nextSlots(spec, todayIn(timezone), 8) };
  }, [freq, interval, startDate, timezone, weekdays, monthMode, monthDay, nth, nthDay, skips, endMode, until, count, programs]);

  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[freq];

  return (
    <fieldset className="span-all recurrence">
      <legend>Schedule</legend>
      <input type="hidden" name="scheduleBuilder" value="1" />
      <input type="hidden" name="recurrenceSpec" value={"spec" in result && result.spec ? JSON.stringify(result.spec) : ""} />
      <div className="inline-fields">
        <label>
          Repeats
          <select value={freq} onChange={(e) => setFreq(e.target.value as RecurrenceSpec["freq"])}>
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
            <option value="YEARLY">Yearly</option>
          </select>
        </label>
        <label>
          Every
          <input type="number" min={1} max={52} value={interval} onChange={(e) => setIntervalCount(Number(e.target.value) || 1)} />
        </label>
        <span className="unit">
          {unit}
          {interval === 1 ? "" : "s"}
        </span>
        <label>
          Starting
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
        </label>
      </div>

      {freq === "WEEKLY" ? (
        <div role="group" aria-label="Days of the week" className="day-picks">
          {RECURRENCE_WEEKDAYS.map((d) => (
            <label key={d} className="check">
              <input
                type="checkbox"
                checked={weekdays.includes(d)}
                onChange={() => setWeekdays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))}
              />
              {DAY_LABEL[d]}
            </label>
          ))}
        </div>
      ) : null}

      {freq === "MONTHLY" ? (
        <div className="inline-fields center">
          <label className="check">
            <input type="radio" checked={monthMode === "NTH"} onChange={() => setMonthMode("NTH")} />
            On the
          </label>
          <select value={nth} onChange={(e) => setNth(Number(e.target.value))} disabled={monthMode !== "NTH"} aria-label="Which week">
            {NTH_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select
            value={nthDay}
            onChange={(e) => setNthDay(e.target.value as RecurrenceWeekday)}
            disabled={monthMode !== "NTH"}
            aria-label="Weekday"
          >
            {RECURRENCE_WEEKDAYS.map((d) => (
              <option key={d} value={d}>
                {DAY_LABEL[d]}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="radio" checked={monthMode === "DAY"} onChange={() => setMonthMode("DAY")} />
            On day
          </label>
          <select
            value={monthDay}
            onChange={(e) => setMonthDay(Number(e.target.value))}
            disabled={monthMode !== "DAY"}
            aria-label="Day of the month"
          >
            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
            <option value={-1}>last day</option>
          </select>
        </div>
      ) : null}

      <div className="inline-fields">
        <label>
          Ends
          <select value={endMode} onChange={(e) => setEndMode(e.target.value as typeof endMode)}>
            <option value="NEVER">Never</option>
            <option value="UNTIL">On a date</option>
            <option value="COUNT">After a number of times</option>
          </select>
        </label>
        {endMode === "UNTIL" ? (
          <label>
            Last date
            <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} required />
          </label>
        ) : null}
        {endMode === "COUNT" ? (
          <label>
            Times
            <input type="number" min={1} max={1000} value={count} onChange={(e) => setCount(Number(e.target.value) || 1)} />
          </label>
        ) : null}
      </div>

      <label>
        Skip these dates (one per line, like 2026-12-25)
        <textarea rows={2} value={skips} onChange={(e) => setSkips(e.target.value)} placeholder="2026-12-25" />
      </label>
      <label>
        Alternate between programs (optional, one per line: Title | Game)
        <textarea
          rows={2}
          value={programs}
          onChange={(e) => setPrograms(e.target.value)}
          placeholder={"Campaign night | D&D\nBoard game night | Board games"}
        />
      </label>

      <div role="status" aria-live="polite">
        {"error" in result ? (
          <p className="form-message error">{result.error}</p>
        ) : (
          <>
            <p className="recurrence-summary">
              <strong>{result.summary}</strong> <span className="muted">({timezone})</span>
            </p>
            {result.slots.length === 0 ? (
              <p className="muted">No upcoming dates.</p>
            ) : (
              <ol className="date-chips" aria-label="Next dates">
                {result.slots.map((s) => (
                  <li key={s.key}>
                    {dayLabel(s.key)}
                    {s.program ? <span className="muted"> · {s.program.title}</span> : null}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </div>
    </fieldset>
  );
}

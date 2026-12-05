"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { EventSummary } from "../../src/lib/artemis-api";
import { eventStatusLabel } from "../../src/lib/labels";
import { formatTime } from "../../src/lib/format";
import { StatusTag } from "../ui/status-tag";

type ViewMode = "month" | "week";

const pad = (n: number) => String(n).padStart(2, "0");
/** A grid day as "YYYY-MM-DD", from the browser's calendar. */
const localKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * Month or week of events. Days are the server's calendar days, so an event
 * shows on the date its Discord post says. Past days sit in shade.
 */
export function CalendarView({ events, timeZone }: { events: EventSummary[]; timeZone: string }) {
  const [view, setView] = useState<ViewMode>("month");
  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const [gameSystem, setGameSystem] = useState("all");
  const [status, setStatus] = useState("all");

  const dayOf = useMemo(() => {
    const fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    return (iso: string) => fmt.format(new Date(iso));
  }, [timeZone]);
  const todayKey = dayOf(new Date().toISOString());

  const systems = [...new Set(events.map((e) => e.gameSystem))].sort();
  const statusOptions = [...new Map(events.map((e) => [eventStatusLabel(e).label, e])).keys()].sort();

  const filtered = useMemo(
    () =>
      events.filter((event) => {
        if (gameSystem !== "all" && event.gameSystem !== gameSystem) return false;
        if (status !== "all" && eventStatusLabel(event).label !== status) return false;
        return true;
      }),
    [events, gameSystem, status],
  );

  const byDay = useMemo(() => {
    const map = new Map<string, EventSummary[]>();
    for (const event of [...filtered].sort((a, b) => a.startAt.localeCompare(b.startAt))) {
      const key = dayOf(event.startAt);
      map.set(key, [...(map.get(key) ?? []), event]);
    }
    return map;
  }, [filtered, dayOf]);

  const monthStart = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
  const gridStart = new Date(monthStart);
  gridStart.setDate(monthStart.getDate() - monthStart.getDay());
  const monthDays = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    return d;
  });
  const weekStart = new Date(anchorDate);
  weekStart.setDate(anchorDate.getDate() - anchorDate.getDay());
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(weekStart.getDate() + i);
    return d;
  });
  const days = view === "month" ? monthDays : weekDays;

  const move = (delta: number) => {
    const n = new Date(anchorDate);
    if (view === "week") n.setDate(n.getDate() + delta * 7);
    else n.setMonth(n.getMonth() + delta, 1);
    setAnchorDate(n);
  };

  const heading =
    view === "month"
      ? new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(anchorDate)
      : `Week of ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(weekStart)}`;

  return (
    <section className="section-panel calendar" aria-labelledby="calendar-heading">
      <div className="calendar-toolbar">
        <h2 id="calendar-heading" aria-live="polite">
          {heading}
        </h2>
        <div className="calendar-controls">
          <button className="button secondary small" type="button" onClick={() => move(-1)} aria-label={`Previous ${view}`}>
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button className="button secondary small" type="button" onClick={() => setAnchorDate(new Date())}>
            Today
          </button>
          <button className="button secondary small" type="button" onClick={() => move(1)} aria-label={`Next ${view}`}>
            <ChevronRight size={16} aria-hidden />
          </button>
          <div className="segmented" role="radiogroup" aria-label="View">
            {(["month", "week"] as const).map((v) => (
              <label key={v}>
                <input type="radio" name="calendar-view" checked={view === v} onChange={() => setView(v)} />
                <span>{v === "month" ? "Month" : "Week"}</span>
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="calendar-filters">
        <label>
          Game or activity
          <select value={gameSystem} onChange={(e) => setGameSystem(e.target.value)}>
            <option value="all">All</option>
            {systems.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">All</option>
            {statusOptions.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="calendar-weekdays" aria-hidden>
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <ol className="calendar-grid" data-view={view}>
        {days.map((date) => {
          const key = localKey(date);
          const entries = byDay.get(key) ?? [];
          const outside = view === "month" && date.getMonth() !== anchorDate.getMonth();
          const when = key < todayKey ? "past" : key === todayKey ? "today" : "future";
          return (
            <li key={key} className="calendar-cell" data-when={when} data-outside={outside ? "" : undefined}>
              <div className="calendar-cell-head">
                <span className="calendar-date">
                  <span className="weekday-inline">
                    {new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(date)}{" "}
                  </span>
                  {date.getDate()}
                  {when === "today" ? <span className="today-flag">Today</span> : null}
                </span>
                {when !== "past" ? (
                  <Link
                    className="calendar-add"
                    href={`/?createDate=${key}#create-event`}
                    aria-label={`Create an event on ${new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" }).format(date)}`}
                  >
                    <Plus size={14} aria-hidden />
                  </Link>
                ) : null}
              </div>
              {entries.length > 0 ? (
                <ul>
                  {entries.map((event) => {
                    const s = eventStatusLabel(event);
                    return (
                      <li key={event.id}>
                        <Link
                          href={`/events/${event.id}`}
                          className={event.status === "CANCELLED" ? "is-cancelled" : undefined}
                        >
                          <span className="cal-time">{formatTime(event.startAt, timeZone)}</span>
                          <span className="cal-title">{event.title}</span>
                        </Link>
                        {s.tone !== "ok" ? (
                          <StatusTag tone={s.tone}>{s.label}</StatusTag>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

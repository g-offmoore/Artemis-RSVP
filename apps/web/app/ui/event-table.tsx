import Link from "next/link";
import type { EventSummary } from "../../src/lib/artemis-api";
import { formatRange } from "../../src/lib/format";
import { eventStatusLabel } from "../../src/lib/labels";
import { StatusTag } from "./status-tag";

type Row = EventSummary & { seriesId?: string | null };

function EventRows({ events, timeZone, past }: { events: Row[]; timeZone: string; past?: boolean }) {
  return (
    <>
      {events.map((event) => {
        const status = eventStatusLabel(event);
        const cancelled = event.status === "CANCELLED";
        return (
          <tr key={event.id} className={past ? "row-past" : undefined}>
            <td>
              <Link href={`/events/${event.id}`} className={cancelled ? "is-cancelled" : undefined}>
                <strong>{event.title}</strong>
              </Link>
              <div className="muted" style={{ fontSize: "var(--text-sm)" }}>
                {event.gameSystem}
              </div>
              <div className="phone-only" style={{ fontSize: "var(--text-sm)" }}>
                {formatRange(event.startAt, event.endAt, timeZone)}
              </div>
            </td>
            <td className="col-when" style={{ whiteSpace: "nowrap" }}>{formatRange(event.startAt, event.endAt, timeZone)}</td>
            <td>
              <StatusTag tone={status.tone}>{status.label}</StatusTag>
            </td>
            <td className="num">
              {event._count?.participants ?? 0}
              {event.capacity ? <span className="muted"> of {event.capacity}</span> : null}
            </td>
            <td className="num col-groups">{event._count?.tables ?? 0}</td>
          </tr>
        );
      })}
    </>
  );
}

function Head() {
  return (
    <thead>
      <tr>
        <th>Event</th>
        <th className="col-when">When</th>
        <th>Status</th>
        <th className="num">Signed up</th>
        <th className="num col-groups">Groups</th>
      </tr>
    </thead>
  );
}

/**
 * Upcoming events in time order under a "Now" line; past events fold away
 * below, newest first, so nothing silently disappears.
 */
export function EventTable({
  events,
  timeZone,
  now = Date.now(),
  limit,
  showPast = true,
}: {
  events: Row[];
  timeZone: string;
  now?: number;
  /** Show only the next few upcoming events. */
  limit?: number;
  showPast?: boolean;
}) {
  const ends = (e: Row) => new Date(e.endAt ?? e.startAt).getTime();
  const upcoming = events
    .filter((e) => ends(e) >= now)
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .slice(0, limit ?? Infinity);
  const past = events.filter((e) => ends(e) < now).sort((a, b) => b.startAt.localeCompare(a.startAt));

  return (
    <>
      <div className="table-wrap">
        <table className="table events-table">
          <Head />
          <tbody>
            <tr className="now-row" aria-hidden="true">
              <td colSpan={5}>
                <span>NOW</span>
              </td>
            </tr>
            <EventRows events={upcoming} timeZone={timeZone} />
            {upcoming.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted">
                  Nothing scheduled from now on.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {showPast && past.length > 0 ? (
        <details className="section-panel">
          <summary>
            <div>
              <h2>Past events</h2>
              <p>{past.length} finished or cancelled, newest first.</p>
            </div>
          </summary>
          <div className="table-wrap">
            <table className="table events-table">
              <Head />
              <tbody>
                <EventRows events={past} timeZone={timeZone} past />
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </>
  );
}

import Link from "next/link";
import { CalendarRange } from "lucide-react";
import {
  artemisApi,
  EventSeriesDetail,
  GuildSettings,
} from "../../../src/lib/artemis-api";
import { requireSession } from "../../../src/lib/auth";
import { GenerateOccurrencesForm } from "./generate-form";
import { SeriesSignupOptionsPanel } from "./signup-options-panel";
import { ExportLinks } from "../../export-links";
import { seriesScheduleLabel } from "../../../src/lib/series-schedule";
import type { RecurrenceSpec } from "@artemis/domain/recurrence";
import { ScheduleEditor } from "./schedule-editor";

type UpcomingSlots = {
  summary: string;
  spec: RecurrenceSpec;
  slots: Array<{ key: string; program: { title: string } | null }>;
};


function formatHour(hour: number, minute: number) {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  const ampm = hour < 12 ? "AM" : "PM";
  return `${h}:${String(minute).padStart(2, "0")} ${ampm}`;
}

export default async function SeriesDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const [series, settings, upcoming] = await Promise.all([
    artemisApi<EventSeriesDetail>(`/api/v1/series/${id}`, { guildId }),
    artemisApi<GuildSettings>(
      `/api/v1/guild-settings?guildId=${guildId}`,
      { guildId },
    ).catch(() => null),
    artemisApi<UpcomingSlots>(`/api/v1/series/${id}/upcoming-slots?count=6`, { guildId }).catch(() => null),
  ]);

  const eventTimeZone =
    settings?.defaultTimezone ??
    process.env.ARTEMIS_EVENT_TIME_ZONE ??
    "America/New_York";

  const upcomingEvents = series.events.filter(
    (e) => e.status !== "CANCELLED" && e.status !== "ARCHIVED",
  );
  const timelineEvents = [...series.events].sort(
    (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
  );

  return (
    <>
      <section className="page-title">
        <div>
          <Link className="muted" href="/series">
            Back to series
          </Link>
          <h1>
            <CalendarRange
              size={20}
              style={{ verticalAlign: "middle", marginRight: "0.5rem" }}
            />
            {series.name}
          </h1>
          <p className="muted">
            {seriesScheduleLabel(series)} &mdash;{" "}
            {formatHour(series.defaultStartHour, series.defaultStartMinute)},{" "}
            {series.defaultDurationMinutes / 60}h &mdash;{" "}
            {series.defaultGameSystem}
          </p>
        </div>
      </section>

      <section className="grid">
        <div className="stat">
          <span className="muted">Total events</span>
          <strong>{series._count.events}</strong>
        </div>
        <div className="stat">
          <span className="muted">Upcoming</span>
          <strong>{upcomingEvents.length}</strong>
        </div>
      </section>

      <section className="section-panel" aria-labelledby="generate-heading">
        <div className="section-heading">
          <div>
            <h2 id="generate-heading">Generate Occurrences</h2>
            <p className="muted">
              Creates the next N events starting after the last generated
              occurrence. Each generated event uses the series defaults and can
              be individually edited.
            </p>
          </div>
        </div>
        {upcoming ? (
          <p className="muted">
            {upcoming.slots.length === 0
              ? "The schedule has no more dates."
              : `Next dates: ${upcoming.slots
                  .map((s) => (s.program ? `${s.key} (${s.program.title})` : s.key))
                  .join(", ")}`}
          </p>
        ) : null}
        <GenerateOccurrencesForm seriesId={series.id} />
      </section>

      <ScheduleEditor
        seriesId={series.id}
        timezone={eventTimeZone}
        spec={upcoming?.spec ?? null}
        template={{
          defaultTitle: series.defaultTitle || series.name,
          defaultGameSystem: series.defaultGameSystem,
          defaultDescription: series.defaultDescription ?? null,
          defaultStartHour: series.defaultStartHour,
          defaultStartMinute: series.defaultStartMinute,
          defaultDurationMinutes: series.defaultDurationMinutes,
        }}
        occurrences={upcomingEvents.map((e) => ({
          id: e.id,
          label: `${new Intl.DateTimeFormat("en-US", { timeZone: eventTimeZone, dateStyle: "medium" }).format(new Date(e.startAt))} · ${e.title}`,
        }))}
      />

      {series.eventType && (
        <SeriesSignupOptionsPanel seriesId={series.id} current={series.eventType} />
      )}
      <ExportLinks scope="seriesId" id={series.id} />

      <h2>Upcoming Events in This Series</h2>
      {upcomingEvents.length === 0 ? (
        <p className="muted">No upcoming events. Generate occurrences above.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Event</th>
              <th>Date</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {upcomingEvents.map((event) => (
              <tr key={event.id}>
                <td>
                  <Link href={`/events/${event.id}`}>{event.title}</Link>
                </td>
                <td>
                  {new Intl.DateTimeFormat("en-US", {
                    timeZone: eventTimeZone,
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(event.startAt))}
                </td>
                <td>
                  <span className="status">{event.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <section
        className="section-panel"
        aria-labelledby="series-timeline-heading"
      >
        <div className="section-heading">
          <div>
            <h2 id="series-timeline-heading">Series Timeline</h2>
            <p className="muted">
              Generated occurrences in chronological order, including already
              completed events.
            </p>
          </div>
          <Link className="button secondary" href="/#upcoming-events">
            Back to upcoming events
          </Link>
        </div>
        {timelineEvents.length === 0 ? (
          <p className="muted">No events generated for this series yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Event</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {timelineEvents.map((event) => (
                <tr key={event.id}>
                  <td>
                    {new Intl.DateTimeFormat("en-US", {
                      timeZone: eventTimeZone,
                      dateStyle: "full",
                      timeStyle: "short",
                    }).format(new Date(event.startAt))}
                  </td>
                  <td>
                    <Link href={`/events/${event.id}`}>{event.title}</Link>
                  </td>
                  <td>
                    <span className="status">{event.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

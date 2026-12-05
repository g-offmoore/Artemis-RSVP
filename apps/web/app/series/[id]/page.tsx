import Link from "next/link";
import { AlertTriangle } from "lucide-react";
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
import { formatDate, formatRange } from "../../../src/lib/format";
import { eventStatusLabel } from "../../../src/lib/labels";
import { StatusTag } from "../../ui/status-tag";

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

function lengthLabel(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}

// "2026-12-11" as "Fri, Dec 11".
function dayLabel(key: string) {
  const d = new Date(`${key}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return key;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(d);
}

export default async function SeriesDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const [series, settings, upcoming] = await Promise.all([
    artemisApi<EventSeriesDetail>(`/api/v1/series/${id}`, { guildId }),
    artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${guildId}`, { guildId }).catch(() => null),
    artemisApi<UpcomingSlots>(`/api/v1/series/${id}/upcoming-slots?count=6`, { guildId }).catch(() => null),
  ]);

  const eventTimeZone = settings?.defaultTimezone ?? process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York";

  // The API returns this series' events from now on, oldest first.
  const upcomingEvents = series.events.filter((e) => e.status !== "CANCELLED" && e.status !== "ARCHIVED");
  const unposted = upcomingEvents.filter((e) => !e.messageId);

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link href="/series">Series</Link>
        <span aria-hidden>/</span>
        <span aria-current="page">{series.name}</span>
      </nav>
      <section className="page-title">
        <div>
          <h1>{series.name}</h1>
          <p>
            {upcoming?.summary ?? seriesScheduleLabel(series)} · {formatHour(series.defaultStartHour, series.defaultStartMinute)} for{" "}
            {lengthLabel(series.defaultDurationMinutes)} · {series.defaultGameSystem}
          </p>
        </div>
      </section>

      {unposted.length > 0 ? (
        <div className="notice" data-tone="warn" role="status">
          <AlertTriangle size={18} aria-hidden />
          <p>
            <strong>
              {unposted.length} {unposted.length === 1 ? "event isn't" : "events aren't"} posted yet.
            </strong>{" "}
            A series makes events without posting them. Open each one to post it, or set a time for it to post on its own.
          </p>
        </div>
      ) : null}

      <section className="subsection first" aria-labelledby="series-events-heading">
        <h2 id="series-events-heading">Upcoming events</h2>
        {upcomingEvents.length === 0 ? (
          <p className="empty-state">No upcoming events. Make the next ones below.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Event</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {upcomingEvents.map((event) => {
                  const status = eventStatusLabel(event);
                  return (
                    <tr key={event.id}>
                      <td style={{ whiteSpace: "nowrap" }}>{formatRange(event.startAt, event.endAt, eventTimeZone)}</td>
                      <td>
                        <Link href={`/events/${event.id}`}>{event.title}</Link>
                      </td>
                      <td>
                        <StatusTag tone={status.tone}>{status.label}</StatusTag>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section-panel" aria-labelledby="generate-heading">
        <h2 id="generate-heading">Make the next events</h2>
        <p className="muted">
          Artemis picks up after the last event it made, using this series&apos; settings. You can change each event after.
        </p>
        {upcoming ? (
          upcoming.slots.length === 0 ? (
            <p className="muted">The schedule has no more dates.</p>
          ) : (
            <>
              <p className="label-line">Next dates on the schedule</p>
              <ol className="date-chips" aria-label="Next dates on the schedule">
                {upcoming.slots.map((s) => (
                  <li key={s.key}>
                    {dayLabel(s.key)}
                    {s.program ? <span className="muted"> · {s.program.title}</span> : null}
                  </li>
                ))}
              </ol>
            </>
          )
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
          label: `${formatDate(e.startAt, eventTimeZone)} · ${e.title}`,
        }))}
      />

      {series.eventType && <SeriesSignupOptionsPanel seriesId={series.id} current={series.eventType} />}
      <ExportLinks scope="seriesId" id={series.id} />
    </>
  );
}

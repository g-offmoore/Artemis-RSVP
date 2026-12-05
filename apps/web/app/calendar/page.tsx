import { CalendarView } from "./calendar-view";
import { CalendarFeeds } from "./calendar-feeds";
import { artemisApi, CalendarFeedList, EventSeriesSummary, EventSummary, GuildSettings } from "../../src/lib/artemis-api";
import { requireSession } from "../../src/lib/auth";

export const metadata = { title: "Calendar" };

export default async function CalendarPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const [events, feeds, series, settings] = await Promise.all([
    artemisApi<EventSummary[]>(`/api/v1/events?guildId=${guildId}`, { guildId }),
    artemisApi<CalendarFeedList>(`/api/v1/calendar-feeds?guildId=${guildId}`, { guildId }).catch(
      () => ({ feeds: [], personalCount: 0 }) as CalendarFeedList,
    ),
    artemisApi<EventSeriesSummary[]>(`/api/v1/series?guildId=${guildId}`, { guildId }).catch(
      () => [] as EventSeriesSummary[],
    ),
    artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${guildId}`, { guildId }).catch(() => null),
  ]);
  const timeZone = settings?.defaultTimezone ?? process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York";

  return (
    <>
      <section className="page-title">
        <div>
          <h1>Calendar</h1>
          <p>Every event by day, in the server&apos;s time zone. Use + on a day to start an event there.</p>
        </div>
      </section>
      <CalendarView events={events} timeZone={timeZone} />
      <CalendarFeeds list={feeds} series={series.map((s) => ({ id: s.id, name: s.name }))} timeZone={timeZone} />
      <details className="section-panel" id="range-export">
        <summary>
          <div>
            <h2>Export a date range</h2>
            <p>CSV of every event that starts in the range, up to a year.</p>
          </div>
        </summary>
        <form className="form-grid compact" action="/api/exports" method="get">
          <label>
            What
            <select name="kind" defaultValue="signups">
              <option value="signups">Signups</option>
              <option value="seating">Seating</option>
              <option value="attendance">Attendance</option>
            </select>
          </label>
          <label>
            From
            <input name="from" type="date" required />
          </label>
          <label>
            To (not included)
            <input name="to" type="date" required />
          </label>
          <div className="form-actions">
            <button className="button secondary" type="submit">
              Download CSV
            </button>
          </div>
        </form>
        <p className="muted" style={{ marginBottom: 0 }}>
          Range days are counted in UTC.
        </p>
      </details>
    </>
  );
}

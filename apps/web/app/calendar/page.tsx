import { CalendarView } from "./calendar-view";
import { CalendarFeeds } from "./calendar-feeds";
import { artemisApi, CalendarFeedList, EventSeriesSummary, EventSummary } from "../../src/lib/artemis-api";
import { requireSession } from "../../src/lib/auth";

export default async function CalendarPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const [events, feeds, series] = await Promise.all([
    artemisApi<EventSummary[]>(`/api/v1/events?guildId=${guildId}`, { guildId }),
    artemisApi<CalendarFeedList>(`/api/v1/calendar-feeds?guildId=${guildId}`, { guildId }).catch(
      () => ({ feeds: [], personalCount: 0 }) as CalendarFeedList,
    ),
    artemisApi<EventSeriesSummary[]>(`/api/v1/series?guildId=${guildId}`, { guildId }).catch(
      () => [] as EventSeriesSummary[],
    ),
  ]);

  return (
    <>
      <CalendarView events={events} />
      <CalendarFeeds list={feeds} series={series.map((s) => ({ id: s.id, name: s.name }))} />
      <section className="section-panel" aria-labelledby="range-export-heading">
        <div className="section-heading">
          <div>
            <h2 id="range-export-heading">Export a date range</h2>
            <p className="muted">CSV of every event that starts in the range (up to a year). Dates are UTC days.</p>
          </div>
        </div>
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
      </section>
    </>
  );
}

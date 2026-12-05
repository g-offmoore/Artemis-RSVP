import Link from "next/link";
import { Plus } from "lucide-react";
import { artemisApi, EventSeriesSummary } from "../../src/lib/artemis-api";
import { requireSession } from "../../src/lib/auth";
import { seriesScheduleLabel } from "../../src/lib/series-schedule";

export const metadata = { title: "Series" };

function formatHour(hour: number, minute: number) {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

export default async function SeriesPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const seriesList = await artemisApi<EventSeriesSummary[]>(`/api/v1/series?guildId=${guildId}`, { guildId }).catch(
    () => [] as EventSeriesSummary[],
  );

  return (
    <>
      <section className="page-title">
        <div>
          <h1>Series</h1>
          <p>Events that repeat. A series makes each event for you; you post them.</p>
        </div>
        <div className="page-actions">
          <Link className="button" href="/series/new">
            <Plus size={16} aria-hidden />
            New series
          </Link>
        </div>
      </section>

      {seriesList.length === 0 ? (
        <section className="empty-state-card">
          <h3>No series yet</h3>
          <p>Set one up for game nights that repeat, and Artemis makes the events on schedule.</p>
          <Link className="button" href="/series/new">
            Set up a series
          </Link>
        </section>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Series</th>
                <th>Schedule</th>
                <th className="num">Events made</th>
              </tr>
            </thead>
            <tbody>
              {seriesList.map((s) => (
                <tr key={s.id}>
                  <td>
                    <Link href={`/series/${s.id}`}>
                      <strong>{s.name}</strong>
                    </Link>
                    <div className="muted" style={{ fontSize: "var(--text-sm)" }}>
                      {s.defaultGameSystem}
                    </div>
                  </td>
                  <td>
                    {seriesScheduleLabel(s)}, {formatHour(s.defaultStartHour, s.defaultStartMinute)}
                  </td>
                  <td className="num">{s._count.events}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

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
    </>
  );
}

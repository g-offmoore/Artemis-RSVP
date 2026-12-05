import Link from "next/link";
import { Plus, Repeat } from "lucide-react";
import { artemisApi, EventSummary, GuildSettings } from "../../src/lib/artemis-api";
import { requireSession } from "../../src/lib/auth";
import { EventTable } from "../ui/event-table";

export const metadata = { title: "Events" };

export default async function EventsPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const [events, settings] = await Promise.all([
    artemisApi<EventSummary[]>(`/api/v1/events?guildId=${guildId}`, { guildId }),
    artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${guildId}`, { guildId }).catch(() => null),
  ]);
  const timeZone = settings?.defaultTimezone ?? process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York";

  return (
    <>
      <section className="page-title">
        <div>
          <h1>Events</h1>
          <p>Every event in this server. Upcoming first; past events sit below the line.</p>
        </div>
        <div className="page-actions">
          <Link className="button secondary" href="/series/new">
            <Repeat size={16} aria-hidden />
            New series
          </Link>
          <Link className="button" href="/#create-event">
            <Plus size={16} aria-hidden />
            New event
          </Link>
        </div>
      </section>
      {events.length === 0 ? (
        <section className="empty-state-card">
          <h3>No events yet</h3>
          <p>Create one-off events from Today, or set up a series that makes them for you.</p>
          <div className="empty-state-actions">
            <Link className="button" href="/#create-event">
              Create an event
            </Link>
            <Link className="button secondary" href="/series/new">
              Set up a series
            </Link>
          </div>
        </section>
      ) : (
        <EventTable events={events} timeZone={timeZone} />
      )}
    </>
  );
}

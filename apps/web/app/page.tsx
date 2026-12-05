import Link from "next/link";
import { ArrowRight, Repeat } from "lucide-react";
import { artemisApi, EventSummary, GuildSettings, GuildSummary } from "../src/lib/artemis-api";
import { requireSession } from "../src/lib/auth";
import { formatDate, formatRange, relativeTime } from "../src/lib/format";
import { EventCreateForm } from "./event-create-form";
import { EventTable } from "./ui/event-table";
import { StatusTag } from "./ui/status-tag";

export const metadata = { title: "Today" };

type NeedsYou = { id: string; href: string; title: string; when: string; word: string; why: string };

export default async function TodayPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const [events, settings, allGuilds] = await Promise.all([
    artemisApi<EventSummary[]>(`/api/v1/events?guildId=${guildId}`, { guildId }),
    artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${guildId}`, { guildId }).catch(() => null),
    artemisApi<GuildSummary[]>("/api/v1/guilds").catch(() => [] as GuildSummary[]),
  ]);

  // Only servers this session can create events in.
  const authorizedGuilds = session.isPlatformAdmin
    ? allGuilds
    : allGuilds.filter((g) => session.guilds.some((sg) => sg.guildId === g.guildId));

  const timeZone = settings?.defaultTimezone ?? process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York";
  const now = Date.now();
  const upcoming = events
    .filter((e) => e.status !== "CANCELLED" && new Date(e.endAt ?? e.startAt).getTime() >= now)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));

  // Things only an organizer can move forward, soonest first.
  const needsYou: NeedsYou[] = [];
  for (const e of upcoming) {
    const base = { href: `/events/${e.id}`, title: e.title, when: formatRange(e.startAt, e.endAt, timeZone) };
    if (e.publishLastError) {
      needsYou.push({ ...base, id: `${e.id}-publish`, word: "Failed", why: `Scheduled post failed: ${e.publishLastError}` });
    } else if (e.status === "DRAFT") {
      needsYou.push({
        ...base,
        id: `${e.id}-draft`,
        word: "Draft",
        why: e.publishAt
          ? `Posts on its own ${formatDate(e.publishAt, timeZone)}.`
          : `Not posted. Nobody can sign up yet. Starts ${relativeTime(e.startAt, now)}.`,
      });
    } else if (!e.messageId) {
      needsYou.push({ ...base, id: `${e.id}-post`, word: "Not posted", why: "Made by a series. Post it so people can sign up." });
    }
  }

  return (
    <>
      <section className="page-title">
        <div>
          <h1>Today</h1>
          <p>{formatDate(new Date(now), timeZone)}</p>
        </div>
        <div className="page-actions">
          <Link className="button secondary" href="/series/new">
            <Repeat size={16} aria-hidden />
            New series
          </Link>
        </div>
      </section>

      <section aria-labelledby="needs-you-heading" className="subsection first">
        <h2 id="needs-you-heading">Needs you</h2>
        {needsYou.length === 0 ? (
          <p className="empty-state">Nothing is waiting on you. Upcoming events are posted.</p>
        ) : (
          <ul className="needs-list">
            {needsYou.map((item) => (
              <li key={item.id}>
                <Link href={item.href}>
                  <span className="needs-main">
                    <strong>{item.title}</strong>
                    <span className="muted">{item.when}</span>
                  </span>
                  <span className="needs-why">
                    <StatusTag tone={item.word === "Failed" ? "danger" : "warn"}>{item.word}</StatusTag>
                    <span>{item.why}</span>
                  </span>
                  <ArrowRight size={16} aria-hidden className="needs-go" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="coming-up-heading" className="subsection">
        <div className="section-heading">
          <h2 id="coming-up-heading">Coming up</h2>
          <Link href="/events">All events</Link>
        </div>
        <EventTable events={events} timeZone={timeZone} now={now} limit={6} showPast={false} />
      </section>

      <div id="create-event" className="subsection">
        <EventCreateForm
          defaultGuildId={guildId}
          defaultChannelId={settings?.defaultEventChannelId ?? process.env.DISCORD_EVENT_CHANNEL_ID}
          defaultTimezone={timeZone}
          authorizedGuilds={authorizedGuilds}
        />
      </div>
    </>
  );
}

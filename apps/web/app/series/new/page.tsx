import Link from "next/link";
import { artemisApi, GuildSettings } from "../../../src/lib/artemis-api";
import { requireSession } from "../../../src/lib/auth";
import { SeriesCreateForm } from "./series-create-form";

export const metadata = { title: "New series" };

export default async function NewSeriesPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const settings = await artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${guildId}`, { guildId }).catch(
    () => null,
  );

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link href="/series">Series</Link>
        <span aria-hidden>/</span>
        <span aria-current="page">New series</span>
      </nav>
      <section className="page-title">
        <div>
          <h1>New series</h1>
          <p>A series makes events on a schedule. They start unposted; you post each one, or set times for them to post.</p>
        </div>
      </section>

      <SeriesCreateForm
        guildId={guildId}
        defaultChannelId={settings?.defaultEventChannelId ?? process.env.DISCORD_EVENT_CHANNEL_ID}
        defaultTimezone={settings?.defaultTimezone ?? process.env.ARTEMIS_EVENT_TIME_ZONE}
      />
    </>
  );
}

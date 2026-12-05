import Link from "next/link";
import { artemisApi, AmbassadorProfile, GuildSettings } from "../../../src/lib/artemis-api";
import { formatDate } from "../../../src/lib/format";
import { StatusTag } from "../../ui/status-tag";
import { requireSession } from "../../../src/lib/auth";
import { EditAmbassadorForm } from "./edit-ambassador-form";

export default async function AmbassadorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const [ambassador, settings] = await Promise.all([
    artemisApi<AmbassadorProfile>(`/api/v1/ambassadors/${id}`, { guildId }),
    artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${guildId}`, { guildId }).catch(() => null),
  ]);
  const timeZone = settings?.defaultTimezone ?? process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York";

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link href="/ambassadors">Hosts</Link>
        <span aria-hidden>/</span>
        <span aria-current="page">{ambassador.displayName}</span>
      </nav>
      <section className="page-title">
        <div>
          <h1>{ambassador.displayName}</h1>
          <p>
            <StatusTag tone={ambassador.active ? "ok" : "neutral"}>{ambassador.active ? "Active" : "Inactive"}</StatusTag>{" "}
            <span className="muted">Discord ID {ambassador.discordUserId}</span>
          </p>
        </div>
      </section>

      <dl className="facts">
        <div>
          <dt>Hosted in the last 30 days</dt>
          <dd>{ambassador.dmCountLast30Days}</dd>
        </div>
        <div>
          <dt>Pulled in as backup (90 days)</dt>
          <dd>{ambassador.backupPullCountLast90Days}</dd>
        </div>
        <div>
          <dt>Last hosted</dt>
          <dd>{ambassador.lastDmDate ? formatDate(ambassador.lastDmDate, timeZone) : "Not yet"}</dd>
        </div>
        <div>
          <dt>Tables</dt>
          <dd>{ambassador._count?.tables ?? 0}</dd>
        </div>
      </dl>

      <section className="section-panel">
        <h2>Profile</h2>
        <EditAmbassadorForm ambassador={ambassador} />
      </section>
    </>
  );
}

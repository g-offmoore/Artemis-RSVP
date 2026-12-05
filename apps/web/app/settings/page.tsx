import { artemisApi, GuildSettings, SetupCheck, WeeklyDigestSummary } from "../../src/lib/artemis-api";
import { SettingsForm } from "./settings-form";
import { SetupChecklist } from "./setup-checklist";
import { WeeklyDigests } from "./weekly-digests";
import { activeGuildRoles, requireSession } from "../../src/lib/auth";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;

  const [settings, digests, setup] = await Promise.all([
    artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${guildId}`, { guildId }).catch(() => null),
    artemisApi<WeeklyDigestSummary[]>(`/api/v1/weekly-digests?guildId=${guildId}`, { guildId }).catch(
      () => [] as WeeklyDigestSummary[],
    ),
    artemisApi<{ checks: SetupCheck[] }>(`/api/v1/guilds/${encodeURIComponent(guildId)}/setup-check`, { guildId }).catch(
      () => null,
    ),
  ]);

  const hasAdminRoles = (settings?.adminRoleIds?.length ?? 0) > 0;
  const canEdit =
    session.isPlatformAdmin ||
    !hasAdminRoles ||
    (settings?.adminRoleIds ?? []).some((roleId) => activeGuildRoles(session).includes(roleId));
  const serverName = session.guilds.find((g) => g.guildId === guildId)?.name;

  return (
    <>
      <section className="page-title">
        <div>
          <h1>Settings</h1>
          <p>
            {serverName ? `How Artemis works in ${serverName}. ` : ""}Fix anything the setup check flags, then reload.
          </p>
        </div>
      </section>
      <SetupChecklist checks={setup?.checks ?? []} error={!setup} />
      <SettingsForm
        settings={settings}
        canEdit={canEdit}
        currentUserId={session.discordUserId}
        guildId={guildId}
        timeZone={settings?.defaultTimezone ?? process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York"}
      />
      <WeeklyDigests guildId={guildId} digests={digests} canEdit={canEdit} />
    </>
  );
}

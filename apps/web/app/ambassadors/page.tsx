import Link from "next/link";
import { artemisApi, AmbassadorProfile, GuildSettings } from "../../src/lib/artemis-api";
import { RegisterAmbassadorForm } from "./register-ambassador-form";
import { requireSession } from "../../src/lib/auth";
import { formatDate } from "../../src/lib/format";

export const metadata = { title: "Hosts" };

export default async function AmbassadorsPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;

  const [ambassadors, settings] = await Promise.all([
    artemisApi<AmbassadorProfile[]>(`/api/v1/ambassadors?guildId=${guildId}`, { guildId }).catch(
      () => [] as AmbassadorProfile[],
    ),
    artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${guildId}`, { guildId }).catch(() => null),
  ]);
  const timeZone = settings?.defaultTimezone ?? process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York";

  const active = ambassadors.filter((a) => a.active).sort((a, b) => a.displayName.localeCompare(b.displayName));
  const inactive = ambassadors.filter((a) => !a.active);

  return (
    <>
      <section className="page-title">
        <div>
          <h1>Hosts</h1>
          <p>People who run tables or groups: GMs, DMs, ambassadors. Artemis uses this list to staff events and pick backups.</p>
        </div>
        <div className="page-actions">
          <a className="button" href="#register-ambassador">
            Add a host
          </a>
        </div>
      </section>

      {active.length === 0 ? (
        <section className="empty-state-card">
          <h3>No hosts yet</h3>
          <p>Hosts usually add themselves from Discord. Add one here for someone who can&apos;t.</p>
          <a className="button" href="#register-ambassador">
            Add a host
          </a>
        </section>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Host</th>
                <th>Runs</th>
                <th className="num">Seats</th>
                <th className="num">Hosted (30 days)</th>
                <th className="num">Pulled in as backup (90 days)</th>
                <th>Last hosted</th>
              </tr>
            </thead>
            <tbody>
              {active.map((a) => (
                <tr key={a.id}>
                  <td>
                    <Link href={`/ambassadors/${a.id}`}>
                      <strong>{a.displayName}</strong>
                    </Link>
                  </td>
                  <td>{a.supportedGameSystems.join(", ") || <span className="muted">Anything</span>}</td>
                  <td className="num">
                    {a.defaultSoftCap} to {a.defaultHardCap}
                  </td>
                  <td className="num">{a.dmCountLast30Days}</td>
                  <td className="num">{a.backupPullCountLast90Days}</td>
                  <td>{a.lastDmDate ? formatDate(a.lastDmDate, timeZone) : <span className="muted">Not yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {inactive.length > 0 && (
        <details className="section-panel">
          <summary>
            <div>
              <h2>Inactive hosts</h2>
              <p>{inactive.length} not offered for new events.</p>
            </div>
          </summary>
          <ul className="plain-list">
            {inactive.map((a) => (
              <li key={a.id}>
                <Link href={`/ambassadors/${a.id}`}>{a.displayName}</Link>
              </li>
            ))}
          </ul>
        </details>
      )}

      <section id="register-ambassador" className="section-panel">
        <h2>Add a host</h2>
        <p className="muted">For someone who can&apos;t add themselves from Discord.</p>
        <RegisterAmbassadorForm />
      </section>
    </>
  );
}

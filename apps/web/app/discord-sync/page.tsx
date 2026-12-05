import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { artemisApi, GuildSettings } from "../../src/lib/artemis-api";
import { formatDateTime } from "../../src/lib/format";
import { messageTypeLabel } from "../../src/lib/labels";
import { requireSession } from "../../src/lib/auth";

type EventRef = { id: string; title: string; startAt?: string };

type SyncFailures = {
  failedRoles: Array<{ id: string; lastError: string | null; failedAt: string | null; event: EventRef }>;
  failedThreadEvents: Array<{ id: string; title: string; startAt: string; threadRetryCount: number }>;
  failedMessageJobs: Array<{ id: string; messageType: string; lastError: string | null; failedAt: string | null; event: EventRef }>;
  failedPostLogs: Array<{ id: string; eventId: string | null; createdAt: string; afterValue: { message?: string } | null }>;
  failedMemberships: Array<{ id: string; discordUserId: string; desired: boolean; lastError: string | null; event: EventRef }>;
  roleCleanupFailures: Array<{ id: string; lastError: string | null; cleanupAttempts: number; event: EventRef }>;
};

function EventLink({ event }: { event: EventRef }) {
  return <Link href={`/events/${event.id}`}>{event.title}</Link>;
}

// Server-wide list of Discord work Artemis could not complete. Each row links
// to the event, where the Discord Sync panel has the repair actions.
export const metadata = { title: "Discord sync" };

export default async function DiscordSyncPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const [failures, settings] = await Promise.all([
    artemisApi<SyncFailures>(`/api/v1/events/discord-sync-failures?guildId=${guildId}`, { guildId }).catch(() => null),
    artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${guildId}`, { guildId }).catch(() => null),
  ]);
  const timeZone = settings?.defaultTimezone ?? process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York";

  const total = failures
    ? failures.failedRoles.length +
      failures.failedThreadEvents.length +
      failures.failedMessageJobs.length +
      failures.failedMemberships.length +
      failures.roleCleanupFailures.length +
      failures.failedPostLogs.length
    : 0;

  return (
    <>
      <section className="page-title">
        <div>
          <h1>Discord sync</h1>
          <p>
            Roles, threads, member access and messages Artemis couldn&apos;t finish in Discord. Open an event to retry
            it from its Discord &amp; messages tab.
          </p>
        </div>
      </section>

      {!failures ? (
        <div className="notice" data-tone="danger" role="alert">
          <p>Couldn&apos;t load sync status. Reload in a minute.</p>
        </div>
      ) : total === 0 ? (
        <div className="notice" data-tone="ok" role="status">
          <CheckCircle2 size={18} aria-hidden />
          <p>
            <strong>Everything is in sync.</strong> Nothing is waiting on Discord.
          </p>
        </div>
      ) : (
        <>
          {failures.failedMemberships.length > 0 && (
            <>
              <h2>Member access</h2>
              <div className="table-wrap"><table className="table">
                <thead>
                  <tr><th>Event</th><th>Discord user</th><th>Change</th><th>Error</th></tr>
                </thead>
                <tbody>
                  {failures.failedMemberships.map((m) => (
                    <tr key={m.id}>
                      <td><EventLink event={m.event} /></td>
                      <td><code>{m.discordUserId}</code></td>
                      <td>{m.desired ? "Grant access" : "Remove access"}</td>
                      <td>{m.lastError ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </>
          )}

          {failures.failedMessageJobs.length > 0 && (
            <>
              <h2>Messages</h2>
              <div className="table-wrap"><table className="table">
                <thead>
                  <tr><th>Event</th><th>Message</th><th>Error</th></tr>
                </thead>
                <tbody>
                  {failures.failedMessageJobs.map((j) => (
                    <tr key={j.id}>
                      <td><EventLink event={j.event} /></td>
                      <td>{messageTypeLabel(j.messageType)}</td>
                      <td>{j.lastError ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </>
          )}

          {(failures.failedRoles.length > 0 || failures.roleCleanupFailures.length > 0) && (
            <>
              <h2>Event roles</h2>
              <div className="table-wrap"><table className="table">
                <thead>
                  <tr><th>Event</th><th>Problem</th><th>Error</th></tr>
                </thead>
                <tbody>
                  {failures.failedRoles.map((r) => (
                    <tr key={r.id}>
                      <td><EventLink event={r.event} /></td>
                      <td>Couldn&apos;t create</td>
                      <td>{r.lastError ?? ""}</td>
                    </tr>
                  ))}
                  {failures.roleCleanupFailures.map((r) => (
                    <tr key={`cleanup-${r.id}`}>
                      <td><EventLink event={r.event} /></td>
                      <td>Couldn&apos;t delete after {r.cleanupAttempts} {r.cleanupAttempts === 1 ? "try" : "tries"}</td>
                      <td>{r.lastError ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </>
          )}

          {failures.failedThreadEvents.length > 0 && (
            <>
              <h2>Event threads</h2>
              <div className="table-wrap"><table className="table">
                <thead>
                  <tr><th>Event</th><th>Automatic attempts</th></tr>
                </thead>
                <tbody>
                  {failures.failedThreadEvents.map((e) => (
                    <tr key={e.id}>
                      <td><EventLink event={e} /></td>
                      <td>{e.threadRetryCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </>
          )}

          {failures.failedPostLogs.length > 0 && (
            <>
              <h2>Recent post failures</h2>
              <div className="table-wrap"><table className="table">
                <thead>
                  <tr><th>Event</th><th>When</th><th>Error</th></tr>
                </thead>
                <tbody>
                  {failures.failedPostLogs.map((log) => (
                    <tr key={log.id}>
                      <td>{log.eventId ? <Link href={`/events/${log.eventId}`}>Open event</Link> : "—"}</td>
                      <td>{formatDateTime(log.createdAt, timeZone)}</td>
                      <td>{log.afterValue?.message ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </>
          )}
        </>
      )}
    </>
  );
}

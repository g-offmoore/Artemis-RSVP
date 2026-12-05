import Link from "next/link";
import {
  AmbassadorProfile,
  artemisApi,
  EventDetail,
  GuildSettings,
  SeatingGroup,
  SignupPreference,
} from "../../../src/lib/artemis-api";
import { requireSession } from "../../../src/lib/auth";
import { AttendancePanel } from "./attendance-panel";
import { BackupDmPanel } from "./backup-dm-panel";
import { DiscordStatus, DiscordSyncPanel } from "./discord-sync-panel";
import { EditEventForm } from "./edit-event-form";
import { EventCopyPanel } from "./event-copy-panel";
import { PublishSchedulePanel } from "./publish-schedule-panel";
import { WaitlistOffersPanel, type WaitlistOfferRow } from "./waitlist-offers-panel";
import { ExportLinks } from "../../export-links";
import { EligibilityRulesPanel } from "./eligibility-rules-panel";
import { EventManagement } from "./event-management";
import { ParticipantsPanel } from "./participants-panel";
import { SignupOptionsPanel } from "./signup-options-panel";

function toDateInputValue(isoString: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(isoString));
}

function toTimeInputValue(isoString: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(isoString));
}

export default async function EventPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const [event, settings, messageJobs, backupDmCandidates, preferences, discordStatus, waitlistOffers, ambassadors] = await Promise.all([
    artemisApi<EventDetail>(`/api/v1/events/${id}`, { guildId }),
    artemisApi<GuildSettings>(
      `/api/v1/guild-settings?guildId=${guildId}`,
      { guildId },
    ).catch(() => null),
    artemisApi<EventDetail["messageJobs"]>(
      `/api/v1/events/${id}/message-jobs`,
      { guildId },
    ).catch(() => []),
    artemisApi<
      Array<{
        rsvpId: string;
        discordUserId: string;
        participantId: string | null;
        backupDmStatus: string | null;
        rsvpCreatedAt: string;
        lastDmDate: string | null;
        dmCountLast30Days: number;
        backupPullCountLast90Days: number;
      }>
    >(`/api/v1/events/${id}/backup-dm/candidates`, { guildId }).catch(() => []),
    // Staff/admin-only: player-with-player and player-with-DM preferences (rules.md §7.5).
    artemisApi<SignupPreference[]>(`/api/v1/events/${id}/preferences`, { guildId }).catch(() => []),
    artemisApi<DiscordStatus>(`/api/v1/events/${id}/discord/status`, { guildId }).catch(() => null),
    artemisApi<WaitlistOfferRow[]>(`/api/v1/events/${id}/waitlist-offers`, { guildId }).catch(() => [] as WaitlistOfferRow[]),
    // Hosts staff can pick when adding a table.
    artemisApi<AmbassadorProfile[]>(`/api/v1/ambassadors?guildId=${guildId}`, { guildId }).catch(() => [] as AmbassadorProfile[]),
  ]);
  const eventTimeZone =
    settings?.defaultTimezone ??
    process.env.ARTEMIS_EVENT_TIME_ZONE ??
    "America/New_York";

  return (
    <>
      <section className="page-title">
        <div>
          <nav className="breadcrumbs" aria-label="Breadcrumb">
            <Link href="/">Dashboard</Link>
            <span>/</span>
            <Link href="/#upcoming-events">Events</Link>
            <span>/</span>
            {event.seriesId ? (
              <Link href={`/series/${event.seriesId}`}>Series</Link>
            ) : (
              <span>Events</span>
            )}
            <span>/</span>
            <span>{event.title}</span>
          </nav>
          <h1>{event.title}</h1>
          <p className="muted">
            {event.gameSystem} &mdash;{" "}
            {new Intl.DateTimeFormat("en-US", {
              timeZone: eventTimeZone,
              dateStyle: "medium",
              timeStyle: "short",
            }).format(new Date(event.startAt))}
            {event.seriesId ? (
              <>
                {" "}
                &mdash;{" "}
                <Link href={`/series/${event.seriesId}`} className="muted">
                  Series &rarr;
                </Link>
              </>
            ) : null}
          </p>
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-end",
            gap: "0.25rem",
          }}
        >
          <span className="status">{event.status}</span>
          {event.messageId ? (
            <a
              className="muted"
              href={`https://discord.com/channels/${event.guildId}/${event.channelId}/${event.messageId}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontSize: "0.75rem" }}
            >
              Discord post &rarr;
            </a>
          ) : event.status !== "CANCELLED" ? (
            <span className="muted" style={{ fontSize: "0.75rem" }}>
              Not published
            </span>
          ) : null}
        </div>
      </section>

      {event.status === "DRAFT" ? (
        <p className="form-message" role="status">
          This is a draft. Nothing is on Discord yet and nobody can sign up. Check the details, then use{" "}
          <strong>Publish Discord post</strong> below, or pick a time to publish it automatically.
        </p>
      ) : null}
      {event.status === "DRAFT" ? (
        <PublishSchedulePanel
          eventId={event.id}
          timeZone={eventTimeZone}
          publishAt={event.publishAt}
          lastError={event.publishLastError}
        />
      ) : null}

      <section className="grid">
        <div className="stat">
          <span className="muted">Participants</span>
          <strong>{event.participants.length}</strong>
        </div>
        <div className="stat">
          <span className="muted">Tables</span>
          <strong>{event.tables.length}</strong>
        </div>
        <div className="stat">
          <span className="muted">
            {event.assignmentLockedAt ? "Confirmed Seated" : "Projected Seated"}
          </span>
          <strong>
            {
              event.assignments.filter((a) =>
                event.assignmentLockedAt
                  ? a.status === "CONFIRMED_SEATED"
                  : a.status === "PROJECTED_SEATED" || a.status === "ASSIGNED",
              ).length
            }
          </strong>
        </div>
        {event.assignmentLockedAt && (
          <div className="stat">
            <span className="muted">Locked</span>
            <strong style={{ fontSize: "0.85rem" }}>
              {new Intl.DateTimeFormat("en-US", {
                timeZone: eventTimeZone,
                dateStyle: "short",
                timeStyle: "short",
              }).format(new Date(event.assignmentLockedAt))}
            </strong>
          </div>
        )}
      </section>

      {event.imageUrl ? (
        <img className="event-graphic" src={event.imageUrl} alt="" />
      ) : null}

      <EventManagement
        eventId={event.id}
        gameSystem={event.gameSystem}
        messageId={event.messageId}
        status={event.status}
        assignmentLockedAt={event.assignmentLockedAt}
        roles={event.roles}
        eventType={event.eventType}
        currentUser={{ discordUserId: session.discordUserId, displayName: session.username }}
        hosts={ambassadors
          .filter((a) => a.active && a.discordUserId !== session.discordUserId)
          .map((a) => ({ discordUserId: a.discordUserId, displayName: a.displayName }))}
      />

      <DiscordSyncPanel
        eventId={event.id}
        status={discordStatus}
        failedJobs={(messageJobs ?? []).filter((job) => job.status === "FAILED")}
      />

      <BackupDmPanel eventId={event.id} candidates={backupDmCandidates ?? []} />

      <EditEventForm
        eventId={event.id}
        defaultTitle={event.title}
        defaultGameSystem={event.gameSystem}
        defaultCapacity={event.capacity}
        defaultDate={toDateInputValue(event.startAt, eventTimeZone)}
        defaultStartTime={toTimeInputValue(event.startAt, eventTimeZone)}
        defaultEndTime={toTimeInputValue(event.endAt, eventTimeZone)}
        defaultImageUrl={event.imageUrl}
        defaultDescription={event.description}
        defaultTimezone={eventTimeZone}
        seriesId={event.seriesId}
        defaultChannelId={event.channelId}
        guildDefaultChannelId={settings?.defaultEventChannelId ?? process.env.DISCORD_EVENT_CHANNEL_ID}
        seriesDefaultChannelId={undefined}
        defaultStatus={event.status}
        defaultEventType={event.seriesId ? "SERIES_OCCURRENCE" : "ONE_SHOT"}
        defaultShortageAlertHours={event.shortageAlertHoursBefore}
        defaultReminderOffsetsMinutes={event.attendeeReminderOffsetsMinutes}
        defaultReminderText={event.attendeeReminderText}
      />

      <EventCopyPanel
        eventId={event.id}
        defaultTitle={event.title}
        defaultStartTime={toTimeInputValue(event.startAt, eventTimeZone)}
        defaultEndTime={toTimeInputValue(event.endAt, eventTimeZone)}
        timeZone={eventTimeZone}
      />

      <ExportLinks scope="eventId" id={event.id} />

      {event.assignmentLockedAt || waitlistOffers.length > 0 ? (
        <WaitlistOffersPanel offers={waitlistOffers} timeZone={eventTimeZone} />
      ) : null}

      <h2>Tables</h2>
      <table className="table">
        <thead>
          <tr>
            <th>Table</th>
            <th>DM / Host</th>
            <th>Type</th>
            <th>Capacity (soft/hard)</th>
            <th>Assigned</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {event.tables.map((table) => {
            const assignedCount = event.assignments.filter(
              (a) =>
                a.eventTableId === table.id &&
                (a.status === "CONFIRMED_SEATED" ||
                  a.status === "PROJECTED_SEATED" ||
                  a.status === "ASSIGNED"),
            ).length;
            return (
              <tr key={table.id}>
                <td>{table.title}</td>
                <td>{table.ambassadorProfile?.displayName ?? "—"}</td>
                <td>{table.tableType}</td>
                <td>
                  {table.softCap}/{table.hardCap}
                </td>
                <td>
                  {assignedCount}/{table.hardCap}
                  {assignedCount > table.softCap ? (
                    <span
                      style={{
                        color: "var(--color-warning, orange)",
                        marginLeft: "0.4rem",
                      }}
                    >
                      (over soft cap)
                    </span>
                  ) : null}
                </td>
                <td>{table.status}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <ParticipantsPanel
        eventId={event.id}
        participants={event.participants}
        assignments={event.assignments}
        tables={event.tables}
      />

      {event.eventType?.requiresAttendanceConfirmation !== false ? (
        <AttendancePanel
          eventId={event.id}
          participants={event.participants}
          isLocked={Boolean(event.assignmentLockedAt)}
        />
      ) : null}

      <EligibilityRulesPanel
        eventId={event.id}
        rules={event.eligibilityRules ?? []}
        settings={settings}
      />

      {event.eventType && (
        <SignupOptionsPanel eventId={event.id} current={event.eventType} />
      )}

      {preferences.length > 0 && (
        <>
          <h2>Signup Preferences</h2>
          <p className="muted">
            Staff/admin-only. Soft hints for assignment — who a player wants to sit with or avoid, and which DM they'd
            prefer or prefer to avoid.
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>Player</th>
                <th>Preference</th>
                <th>Target</th>
                <th>Strength</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {preferences.map((pref) => (
                <tr key={pref.id}>
                  <td className="muted">{pref.userId}</td>
                  <td>{pref.preferenceType.replace("_", " ")}</td>
                  <td className="muted">{pref.targetUserId ?? "—"}</td>
                  <td>{pref.strength}</td>
                  <td className="muted">{pref.note ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {event.seatingGroups && event.seatingGroups.length > 0 && (
        <>
          {/* TODO(product-feedback): Add player-facing dashboard or Discord
          flows to create, join, leave, and manage seating groups; this page
          currently only displays groups returned by the API. */}
          <h2>Seating Groups</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Group ID</th>
                <th>Split Policy</th>
                <th>Members</th>
              </tr>
            </thead>
            <tbody>
              {(event.seatingGroups as SeatingGroup[]).map((group) => (
                <tr key={group.id}>
                  <td className="muted" style={{ fontSize: "0.8rem" }}>
                    {group.id.slice(0, 8)}…
                  </td>
                  <td>{group.splitPolicy}</td>
                  <td>
                    {group.members.map((m) => (
                      <span key={m.id} style={{ marginRight: "0.5rem" }}>
                        {m.displayName ?? m.discordUserId}
                        <span className="muted"> ({m.status})</span>
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {messageJobs && messageJobs.length > 0 && (
        <>
          <h2>Scheduled Messages</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Type</th>
                <th>Scheduled For</th>
                <th>Status</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {messageJobs.map((job) => (
                <tr key={job.id}>
                  <td>{job.messageType}</td>
                  <td>
                    {new Intl.DateTimeFormat("en-US", {
                      timeZone: eventTimeZone,
                      dateStyle: "short",
                      timeStyle: "short",
                    }).format(new Date(job.scheduledFor))}
                  </td>
                  <td>{job.status}</td>
                  <td>
                    {job.status === "SENT" && job.sentAt
                      ? `Sent ${new Date(job.sentAt).toLocaleString()}`
                      : job.status === "FAILED"
                        ? (job.lastError ?? "Unknown error")
                        : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2>Recent Audit</h2>
      <table className="table">
        <thead>
          <tr>
            <th>Action</th>
            <th>Actor</th>
            <th>Time</th>
          </tr>
        </thead>
        <tbody>
          {event.auditLogs.map((log) => (
            <tr key={log.id}>
              <td>{log.action}</td>
              <td>{log.actorDiscordId}</td>
              <td>{new Date(log.createdAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

import Link from "next/link";
import { ArrowUpRight, ClipboardCheck, Copy as CopyIcon, Users } from "lucide-react";
import {
  AmbassadorProfile,
  artemisApi,
  EventDetail,
  GuildSettings,
  SeatingGroup,
  SignupPreference,
} from "../../../src/lib/artemis-api";
import { requireSession } from "../../../src/lib/auth";
import { capitalize, eventWording } from "@artemis/domain/event-kinds";
import { eventStages } from "../../../src/lib/event-stages";
import { formatDate, formatDateTime, formatRange, relativeTime } from "../../../src/lib/format";
import {
  auditActionLabel,
  eventStatusLabel,
  humanize,
  jobStatusLabel,
  messageTypeLabel,
  preferenceLabel,
  splitPolicyLabel,
  tableStatusLabel,
  type Tone,
} from "../../../src/lib/labels";
import { StageTimeline } from "../../ui/stage-timeline";
import { StatusTag } from "../../ui/status-tag";
import { Tabs, type TabSpec } from "../../ui/tabs";
import { AttendancePanel } from "./attendance-panel";
import { BackupDmPanel } from "./backup-dm-panel";
import { DiscordStatus, DiscordSyncPanel } from "./discord-sync-panel";
import { EditEventForm } from "./edit-event-form";
import { EventCopyPanel } from "./event-copy-panel";
import { PublishSchedulePanel } from "./publish-schedule-panel";
import { WaitlistOffersPanel, type WaitlistOfferRow } from "./waitlist-offers-panel";
import { ExportLinks } from "../../export-links";
import { EligibilityRulesPanel } from "./eligibility-rules-panel";
import { CancelEvent, LockSeatingButton, PublishButton, SeatingControls } from "./event-management";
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

const SEATED = ["CONFIRMED_SEATED", "PROJECTED_SEATED", "ASSIGNED"];
const WAITING = ["PROJECTED_WAITLISTED", "CONFIRMED_WAITLISTED", "WAITLISTED"];

type ReadinessItem = { id: string; what: string; tone: Tone; word: string; why: string; href?: string; link?: string };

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

  const w = eventWording(event.eventType, event.gameSystem);
  const takesAttendance = event.eventType?.requiresAttendanceConfirmation !== false;
  // Show people by name; Discord IDs only when they have no signup here.
  const nameById: Record<string, string> = Object.fromEntries(
    event.participants.filter((p) => p.discordUserId).map((p) => [p.discordUserId!, p.displayName]),
  );
  const { stages, current } = eventStages({
    status: event.status,
    messageId: event.messageId,
    assignmentLockedAt: event.assignmentLockedAt,
    startAt: event.startAt,
    endAt: event.endAt,
    seated: w.seated,
    takesAttendance,
  });
  const status = eventStatusLabel(event);
  const cancelled = event.status === "CANCELLED";
  const locked = Boolean(event.assignmentLockedAt);

  const seatedCount = event.assignments.filter((a) =>
    locked ? a.status === "CONFIRMED_SEATED" : SEATED.includes(a.status),
  ).length;
  const waitingCount = event.assignments.filter((a) => WAITING.includes(a.status)).length;
  const seatCapacity = event.tables.reduce((sum, t) => sum + t.hardCap, 0);
  const hostless = event.tables.filter((t) => !t.ambassadorProfile);
  const failedJobs = (messageJobs ?? []).filter((job) => job.status === "FAILED");
  const syncProblems =
    (discordStatus?.memberships.failed ?? 0) + failedJobs.length + (discordStatus?.role?.lastError ? 1 : 0);
  const discordUrl = event.messageId
    ? `https://discord.com/channels/${event.guildId}/${event.channelId}/${event.messageId}`
    : null;

  // --- Stage details -------------------------------------------------------
  const stageDetails = {
    draft: event.status === "DRAFT" ? (event.publishAt ? `Posts ${formatDate(event.publishAt, eventTimeZone)}` : "Only staff can see it") : "Created",
    posted: event.messageId ? "Live in Discord" : "Not posted yet",
    event: formatDate(event.startAt, eventTimeZone),
    seating: locked
      ? `Locked ${formatDate(event.assignmentLockedAt!, eventTimeZone)}`
      : event.tables.length === 0
        ? `No ${w.groups} yet`
        : `${seatedCount} of ${seatCapacity} seated`,
    attendance: "After the event",
  };

  // --- Readiness -----------------------------------------------------------
  const readiness: ReadinessItem[] = [
    event.messageId
      ? { id: "post", what: "Discord post", tone: "ok", word: "Ready", why: "Posted and taking signups." }
      : event.publishLastError
        ? { id: "post", what: "Discord post", tone: "danger", word: "Failed", why: event.publishLastError }
        : {
            id: "post",
            what: "Discord post",
            tone: cancelled ? "neutral" : "warn",
            word: cancelled ? "Not posted" : "Needs you",
            why: event.publishAt
              ? `Posts automatically ${formatDateTime(event.publishAt, eventTimeZone)}.`
              : "Not posted yet. Nobody can sign up until it is.",
          },
  ];
  if (w.hostsEnabled) {
    readiness.push(
      event.tables.length === 0
        ? {
            id: "hosts",
            what: capitalize(w.hosts),
            tone: "warn",
            word: "Needs you",
            why: `No ${w.groups} yet. ${capitalize(w.hosts)} add theirs from Discord.`,
          }
        : hostless.length > 0
          ? {
              id: "hosts",
              what: capitalize(w.hosts),
              tone: "warn",
              word: "Needs you",
              why: `${hostless.length} of ${event.tables.length} ${w.groups} ${hostless.length === 1 ? "has" : "have"} no ${w.host}.`,
              href: "#signups",
              link: `Find a backup ${w.host}`,
            }
          : {
              id: "hosts",
              what: capitalize(w.hosts),
              tone: "ok",
              word: "Ready",
              why: `Every ${w.group} has a ${w.host}.`,
            },
    );
  }
  if (w.seated) {
    readiness.push({
      id: "seating",
      what: "Seating",
      tone: locked ? "ok" : event.tables.length === 0 ? "neutral" : waitingCount > 0 ? "info" : "ok",
      word: locked ? "Locked" : event.tables.length === 0 ? "Not started" : waitingCount > 0 ? `${waitingCount} waiting` : "On track",
      why:
        event.tables.length === 0
          ? `Seating starts once there are ${w.groups} to fill.`
          : `${seatedCount} of ${seatCapacity} seats filled${waitingCount ? `, ${waitingCount} on the waitlist` : ""}.`,
      href: "#seating",
      link: "Open seating",
    });
  } else {
    readiness.push({
      id: "signups",
      what: "Signups",
      tone: "info",
      word: `${event.participants.length}${event.capacity ? ` of ${event.capacity}` : ""}`,
      why: event.capacity ? `${Math.max(0, event.capacity - event.participants.length)} spots left.` : "No limit set.",
      href: "#signups",
      link: `See ${w.attendees}`,
    });
  }
  if (syncProblems > 0) {
    readiness.push({
      id: "sync",
      what: "Discord sync",
      tone: "danger",
      word: "Problem",
      why: `${syncProblems} thing${syncProblems === 1 ? "" : "s"} Artemis couldn't do in Discord.`,
      href: "#messages",
      link: "See what failed",
    });
  }

  // --- Next step -----------------------------------------------------------
  let next: { title: string; why: string; action: React.ReactNode } | null;
  if (cancelled) {
    next = null;
  } else if (current === "draft" || current === "posted") {
    next = {
      title: "Next: post it to Discord",
      why:
        event.status === "DRAFT"
          ? "It's a draft. Check the details, then post it so people can sign up."
          : "This event was made by a series but isn't posted yet. Nobody can sign up until it is.",
      action: <PublishButton eventId={event.id} messageId={event.messageId} status={event.status} primary />,
    };
  } else if (current === "seating") {
    next = {
      title: "Next: lock seating",
      why: `${seatedCount} seated${waitingCount ? `, ${waitingCount} waiting` : ""}. Locking tells everyone where they sit.${hostless.length ? ` ${hostless.length} ${hostless.length === 1 ? w.group : w.groups} still ${hostless.length === 1 ? "needs" : "need"} a ${w.host}.` : ""}`,
      action: <LockSeatingButton eventId={event.id} status={event.status} assignmentLockedAt={event.assignmentLockedAt} primary />,
    };
  } else if (current === "event") {
    next = {
      title: `Next: the event, ${relativeTime(event.startAt)}`,
      why: `${event.participants.length} ${event.participants.length === 1 ? w.attendee : w.attendees} signed up. Check who's coming before the day.`,
      action: (
        <a className="button" href="#signups">
          <Users size={16} aria-hidden />
          See {w.attendees}
        </a>
      ),
    };
  } else if (current === "attendance") {
    next = {
      title: "Next: take attendance",
      why: "Mark who came. It feeds no-show tracking and the post-event follow-up.",
      action: (
        <a className="button" href="#attendance">
          <ClipboardCheck size={16} aria-hidden />
          Take attendance
        </a>
      ),
    };
  } else {
    next = {
      title: "This event is finished",
      why: "Run it again by copying it to a new date.",
      action: (
        <a className="button secondary" href="#details">
          <CopyIcon size={16} aria-hidden />
          Copy event
        </a>
      ),
    };
  }

  // --- Tabs ----------------------------------------------------------------
  const tabs: TabSpec[] = [];

  if (w.seated || w.hostsEnabled) {
    tabs.push({
      id: "seating",
      label: "Seating",
      count: event.tables.length,
      content: (
        <>
          <SeatingControls
            eventId={event.id}
            gameSystem={event.gameSystem}
            status={event.status}
            assignmentLockedAt={event.assignmentLockedAt}
            roles={event.roles}
            eventType={event.eventType}
            showLock={current !== "seating"}
            currentUser={{ discordUserId: session.discordUserId, displayName: session.username }}
            hosts={ambassadors
              .filter((a) => a.active && a.discordUserId !== session.discordUserId)
              .map((a) => ({ discordUserId: a.discordUserId, displayName: a.displayName }))}
          />
          {event.tables.length === 0 ? (
            <p className="empty-state">
              No {w.groups} yet. {capitalize(w.hosts)} add theirs from the Discord post.
            </p>
          ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{capitalize(w.group)}</th>
                  <th>{capitalize(w.host)}</th>
                  {w.usesCategories ? <th>Type</th> : null}
                  <th className="num">Seats</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {event.tables.map((table) => {
                  const assignedCount = event.assignments.filter(
                    (a) => a.eventTableId === table.id && SEATED.includes(a.status),
                  ).length;
                  const label = tableStatusLabel(table.status);
                  return (
                    <tr key={table.id}>
                      <td>
                        <strong className={table.status === "CANCELLED" ? "is-cancelled" : undefined}>{table.title}</strong>
                      </td>
                      <td>
                        {table.ambassadorProfile?.displayName ?? (
                          <StatusTag tone="warn">No {w.host}</StatusTag>
                        )}
                      </td>
                      {w.usesCategories ? <td>{humanize(table.tableType)}</td> : null}
                      <td className="num">
                        {assignedCount} of {table.hardCap}
                        {assignedCount > table.softCap ? (
                          <div className="muted" style={{ fontSize: "var(--text-sm)" }}>
                            over the soft cap of {table.softCap}
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <StatusTag tone={label.tone}>{label.label}</StatusTag>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}

          {locked || waitlistOffers.length > 0 ? (
            <WaitlistOffersPanel
              offers={waitlistOffers}
              timeZone={eventTimeZone}
              names={nameById}
            />
          ) : null}

          {event.seatingGroups && event.seatingGroups.length > 0 ? (
            <>
              {/* TODO(product-feedback): Add player-facing dashboard or Discord
              flows to create, join, leave, and manage seating groups; this page
              currently only displays groups returned by the API. */}
              <h2>Groups who want to sit together</h2>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Group</th>
                      <th>If there&apos;s no room</th>
                      <th>Members</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(event.seatingGroups as SeatingGroup[]).map((group, index) => (
                      <tr key={group.id}>
                        <td>Group {index + 1}</td>
                        <td>{splitPolicyLabel(group.splitPolicy)}</td>
                        <td>
                          {group.members.map((m, i) => (
                            <span key={m.id}>
                              {i > 0 ? ", " : ""}
                              {m.displayName ?? m.discordUserId}
                              {m.status !== "ACCEPTED" ? <span className="muted"> ({humanize(m.status)})</span> : null}
                            </span>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {preferences.length > 0 ? (
            <>
              <h2>Seating requests</h2>
              <p className="muted">
                Only staff see these. Soft hints for seating: who someone wants to sit with or avoid, and which {w.host}{" "}
                they prefer.
              </p>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{capitalize(w.attendee)}</th>
                      <th>Request</th>
                      <th>About</th>
                      <th>How strict</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preferences.map((pref) => (
                      <tr key={pref.id}>
                        <td>{nameById[pref.userId] ?? <code>{pref.userId}</code>}</td>
                        <td>{preferenceLabel(pref.preferenceType)}</td>
                        <td>{pref.targetUserId ? (nameById[pref.targetUserId] ?? <code>{pref.targetUserId}</code>) : "Nobody"}</td>
                        <td>{pref.strength === "HARD" ? "Must" : "Prefer"}</td>
                        <td className="muted">{pref.note ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </>
      ),
    });
  }

  tabs.push({
    id: "signups",
    label: "Signups",
    count: event.participants.length,
    content: (
      <>
        <ParticipantsPanel
          eventId={event.id}
          participants={event.participants}
          assignments={event.assignments}
          tables={event.tables}
        />
        <BackupDmPanel eventId={event.id} candidates={backupDmCandidates ?? []} timeZone={eventTimeZone} />
      </>
    ),
  });

  if (takesAttendance) {
    tabs.push({
      id: "attendance",
      label: "Attendance",
      content: (
        <AttendancePanel eventId={event.id} participants={event.participants} isLocked={Boolean(event.assignmentLockedAt)} />
      ),
    });
  }

  tabs.push({
    id: "messages",
    label: "Discord & messages",
    count: syncProblems || undefined,
    content: (
      <>
        <DiscordSyncPanel eventId={event.id} status={discordStatus} failedJobs={failedJobs} />
        <h2>Scheduled messages</h2>
        {messageJobs && messageJobs.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Message</th>
                  <th>When</th>
                  <th>Status</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {messageJobs.map((job) => {
                  const label = jobStatusLabel(job.status);
                  return (
                    <tr key={job.id}>
                      <td>{messageTypeLabel(job.messageType)}</td>
                      <td>{formatDateTime(job.scheduledFor, eventTimeZone)}</td>
                      <td>
                        <StatusTag tone={label.tone}>{label.label}</StatusTag>
                      </td>
                      <td className="muted">
                        {job.status === "SENT" && job.sentAt
                          ? `Sent ${formatDateTime(job.sentAt, eventTimeZone)}`
                          : job.status === "FAILED"
                            ? (job.lastError ?? "Unknown error")
                            : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No messages scheduled for this event.</p>
        )}
        <h2>History</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>What happened</th>
                <th>By</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {event.auditLogs.map((log) => (
                <tr key={log.id}>
                  <td>{auditActionLabel(log.action)}</td>
                  <td className="muted">{log.actorDiscordId}</td>
                  <td>{formatDateTime(log.createdAt, eventTimeZone)}</td>
                </tr>
              ))}
              {event.auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={3} className="muted">
                    Nothing yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </>
    ),
  });

  tabs.push({
    id: "details",
    label: "Details & settings",
    content: (
      <>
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
        {event.eventType && <SignupOptionsPanel eventId={event.id} current={event.eventType} />}
        <EligibilityRulesPanel eventId={event.id} rules={event.eligibilityRules ?? []} settings={settings} />
        <ExportLinks scope="eventId" id={event.id} />
        {event.messageId ? (
          <div className="section-panel">
            <div className="section-heading" style={{ marginBottom: 0 }}>
              <div>
                <h3>Discord post</h3>
                <p>Edits save to Discord on their own. Update it by hand if it looks out of date.</p>
              </div>
              <PublishButton eventId={event.id} messageId={event.messageId} status={event.status} />
            </div>
          </div>
        ) : null}
        <CancelEvent eventId={event.id} status={event.status} />
      </>
    ),
  });

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link href="/events">Events</Link>
        <span aria-hidden>/</span>
        {event.seriesId ? (
          <>
            <Link href={`/series/${event.seriesId}`}>Series</Link>
            <span aria-hidden>/</span>
          </>
        ) : null}
        <span aria-current="page">{event.title}</span>
      </nav>
      <section className="page-title">
        <div>
          <h1 className={cancelled ? "is-cancelled" : undefined}>{event.title}</h1>
          <p>
            {formatRange(event.startAt, event.endAt, eventTimeZone)} · {event.gameSystem}
            {event.seriesId ? (
              <>
                {" · "}
                <Link href={`/series/${event.seriesId}`}>Part of a series</Link>
              </>
            ) : null}
          </p>
        </div>
        <div className="page-actions">
          <StatusTag tone={status.tone}>{status.label}</StatusTag>
          {discordUrl ? (
            <a className="button secondary small" href={discordUrl} target="_blank" rel="noopener noreferrer">
              View in Discord
              <ArrowUpRight size={14} aria-hidden />
            </a>
          ) : null}
        </div>
      </section>

      {cancelled ? (
        <div className="notice" data-tone="danger" role="status">
          <p>
            <strong>This event is cancelled.</strong> It stays here so you keep the signups and history.
          </p>
        </div>
      ) : null}

      <StageTimeline stages={stages} details={stageDetails} />

      {next ? (
        <section className="next-step docked" aria-labelledby="next-step-title">
          <div>
            <h2 id="next-step-title">{next.title}</h2>
            <p>{next.why}</p>
          </div>
          {next.action}
        </section>
      ) : null}


      <ul className="readiness" aria-label="Readiness">
        {readiness.map((item) => (
          <li key={item.id}>
            <span className="what">
              <StatusTag tone={item.tone}>{item.word}</StatusTag>
              {item.what}
            </span>
            <span className="why">{item.why}</span>
            {item.href ? <a href={item.href}>{item.link}</a> : null}
          </li>
        ))}
      </ul>

      {event.status === "DRAFT" ? (
        <PublishSchedulePanel
          eventId={event.id}
          timeZone={eventTimeZone}
          publishAt={event.publishAt}
          lastError={event.publishLastError}
        />
      ) : null}

      {event.imageUrl ? <img className="event-graphic" src={event.imageUrl} alt="" /> : null}

      <Tabs tabs={tabs} label="Event work areas" />

    </>
  );
}

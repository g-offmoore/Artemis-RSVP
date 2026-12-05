import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import {
  assignmentDeliveryKey,
  attendeeReminderDeliveryKey,
  attendeeReminderMessage,
  backupDmCustomId,
  computeAssignmentLockScheduledFor,
  parseAttendeeReminderKey,
  parseRsvpConfirmationKey,
  rsvpConfirmationMessage,
  TerminalDeliveryError,
  type ReminderRecipient,
  eventWording,
  type EventTypeSettings,
  type EventWording,
} from "@artemis/domain";
import { PrismaService } from "../prisma/prisma.service.js";
import { JobsService } from "../jobs/jobs.service.js";
import { MessageJobsService, SkipDeliveryError, type ClaimedJob } from "./message-jobs.service.js";
import { EventsService } from "./events.service.js";
import { EventSeriesService } from "./event-series.service.js";
import { DiscordRoleService } from "./discord-role.service.js";
import { WeeklyDigestService } from "./weekly-digest.service.js";
import { ScheduledPublishService } from "./scheduled-publish.service.js";
import { NativeEventsService } from "./native-events.service.js";
import { WaitlistOffersService } from "./waitlist-offers.service.js";

const JOB_NAME = "artemis.message-job-poll";

@Injectable()
export class MessageJobWorkerService implements OnModuleInit {
  private readonly logger = new Logger(MessageJobWorkerService.name);

  constructor(
    private readonly jobs: JobsService,
    private readonly messageJobs: MessageJobsService,
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly series: EventSeriesService,
    private readonly discordRole: DiscordRoleService,
    private readonly digests: WeeklyDigestService,
    private readonly scheduledPublish: ScheduledPublishService,
    private readonly nativeEvents: NativeEventsService,
    private readonly waitlistOffers: WaitlistOffersService,
  ) {}

  async onModuleInit() {
    if (process.env.ARTEMIS_STARTUP_CHECK === "true") return;
    if (!this.jobs.isReady()) {
      this.logger.warn("pg-boss not ready; message job worker not registered");
      return;
    }

    const boss = this.jobs.client;

    // Queue must exist before schedule() references it.
    // Swallow "already exists" so restarts are idempotent.
    try {
      await boss.createQueue(JOB_NAME);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes("already exists")) throw err;
    }

    await boss.schedule(JOB_NAME, "* * * * *", {});
    await boss.work(JOB_NAME, async () => {
      await this.runPoll();
    });

    this.logger.log("Message job worker registered (cron: every minute)");
  }

  private async runPoll() {
    // F04: assignment locks are state changes, not Discord messages, so they
    // run even without a bot token. Message deliveries wait (untouched, not
    // failed) until a token is configured.
    const token = process.env.DISCORD_TOKEN;
    if (!token) {
      this.logger.warn("DISCORD_TOKEN not set; processing assignment locks only, messages are waiting");
    }

    const { processed, failed, retried, skipped } = await this.messageJobs.processDueJobs(
      (job) => this.dispatchJob(job, token ?? ""),
      undefined,
      { lockOnly: !token },
    );

    if (processed > 0 || failed > 0 || retried > 0 || skipped > 0) {
      this.logger.log(
        `Message job poll: processed=${processed} failed=${failed} retried=${retried} skipped=${skipped}`,
      );
    }

    // P02: plan attendee reminders for upcoming events in servers that have
    // attendee DMs on (idempotent; also covers events created earlier).
    await this.messageJobs.ensureAttendeeReminderFanouts().catch((err) => {
      this.logger.warn({ err }, "Failed to plan attendee reminders");
    });

    // Auto-generate next series occurrence when the signup window for the
    // latest occurrence is about to open and no future occurrence exists yet.
    await this.autoGenerateSeriesOccurrences().catch((err) => {
      this.logger.warn({ err }, "Failed during auto-generate series occurrences");
    });

    // §12.7: Clean up expired Discord event roles on each cron tick.
    await this.discordRole.processExpiredRoles().catch((err) => {
      this.logger.warn({ err }, "Failed to process expired event roles");
    });

    // Auto-retry transient role/thread creation failures (up to 3 attempts, 15-min backoff).
    await this.discordRole.retryFailedRolesAndThreads().catch((err) => {
      this.logger.warn({ err }, "Failed during auto-retry of event roles/threads");
    });

    // Q08: publish drafts whose scheduled time has come.
    await this.scheduledPublish.tick().then(
      ({ published, failed: publishFailed }) => {
        if (published > 0 || publishFailed > 0) {
          this.logger.log(`Scheduled publish: published=${published} failed=${publishFailed}`);
        }
      },
      (err) => this.logger.warn({ err }, "Failed during scheduled publish"),
    );

    // Q03: expire, re-check and make waitlist seat offers; send offer DMs.
    await this.waitlistOffers.tick().then(
      (r) => {
        if (r.offered || r.expired || r.invalidated || r.notified) {
          this.logger.log(
            `Waitlist offers: offered=${r.offered} expired=${r.expired} invalidated=${r.invalidated} notified=${r.notified}`,
          );
        }
      },
      (err) => this.logger.warn({ err }, "Failed during waitlist offers"),
    );

    // Q04: keep Discord scheduled events in line with Artemis events.
    await this.nativeEvents.tick().then(
      ({ synced, failed: syncFailed }) => {
        if (synced > 0 || syncFailed > 0) {
          this.logger.log(`Discord events: synced=${synced} failed=${syncFailed}`);
        }
      },
      (err) => this.logger.warn({ err }, "Failed during Discord event sync"),
    );

    // P07: keep pinned weekly digests current (debounced edits, hourly repair).
    await this.digests.tick().then(
      ({ edited, failed: digestFailed }) => {
        if (edited > 0 || digestFailed > 0) this.logger.log(`Weekly digests: edited=${edited} failed=${digestFailed}`);
      },
      (err) => this.logger.warn({ err }, "Failed to update weekly digests"),
    );

    // P06: failed rows of live events get another round every few hours.
    await this.discordRole.requeueFailedMemberships().catch((err) => {
      this.logger.warn({ err }, "Failed to requeue failed memberships");
    });

    // F04: converge role/thread membership to desired state (retries, removals
    // after cancel, and backfill after a late role/thread creation).
    await this.discordRole.reconcilePendingMemberships().then(
      ({ synced, failed: membershipFailed }) => {
        if (synced > 0 || membershipFailed > 0) {
          this.logger.log(`Membership reconcile: synced=${synced} failed=${membershipFailed}`);
        }
      },
      (err) => this.logger.warn({ err }, "Failed during Discord membership reconcile"),
    );
  }

  private async dispatchJob(job: ClaimedJob, token: string): Promise<void | { remoteMessageId?: string }> {
    // Revalidate lifecycle before every dispatch (F02): a job claimed after its
    // event was cancelled must not go out, even if it was in flight when the
    // cancellation's bulk update ran.
    const current = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      select: { status: true, eventType: { select: { requiresTableAssignment: true } } },
    });
    if (!current) throw new SkipDeliveryError("Event no longer exists");
    if (current.status === "CANCELLED") throw new SkipDeliveryError("Event was cancelled");
    // K01: seating jobs do nothing for events that don't seat people. Checked
    // at send time, so turning seating off later also stops them.
    if (current.eventType?.requiresTableAssignment === false && SEATING_JOB_TYPES.has(job.messageType)) {
      throw new SkipDeliveryError("Event doesn't use seating");
    }
    if (!token && job.messageType !== "ASSIGNMENT_LOCK") {
      throw new Error("DISCORD_TOKEN not set; delivery will be retried");
    }

    switch (job.messageType) {
      case "PRE_EVENT":
      case "POST_EVENT":
        await this.sendChannelMessage(job, token);
        break;
      case "PREFLIGHT":
        // T-24h readiness pass: capacity/category/DM/backup-DM/guest warnings,
        // private to the organizer. Does not lock anything (rules.md §11.1).
        await this.sendPreflightWarning(job, token);
        break;
      case "REMINDER":
        // Sends organizer warning as a DM to the event creator (not the public
        // channel) per rules.md §4.2, §12.4: organizer warnings are private.
        await this.sendOrganizerWarning(job, token);
        break;
      case "CUSTOM":
        await this.sendBackupDmAsk(job, token);
        break;
      case "ASSIGNMENT_LOCK":
        // P0: run and lock final assignments T-1h before event start (rules.md §11.1).
        await this.runAssignmentLock(job);
        break;
      case "BACKUP_DM_FOLLOW_UP":
        // Fires 1h after the T-3h backup DM ask; notifies organizer if no one accepted.
        await this.sendBackupDmFollowUp(job, token);
        break;
      case "ASSIGNMENT_SEATED":
      case "ASSIGNMENT_WAITLISTED":
        // Per-recipient notices enqueued inside the lock transaction.
        return this.sendAssignmentNotification(job, token);
      case "RSVP_CONFIRMATION":
        return this.sendRsvpConfirmation(job, token);
      case "ATTENDEE_REMINDER_FANOUT":
        await this.fanOutAttendeeReminder(job);
        break;
      case "ATTENDEE_REMINDER":
        return this.sendAttendeeReminder(job, token);
      default:
        // Never mark an unknown job type as sent.
        throw new TerminalDeliveryError(`Unknown messageType ${job.messageType} for job ${job.id}`);
    }
  }

  // ─── PRE_EVENT / POST_EVENT ───────────────────────────────────────────────

  private async sendChannelMessage(
    job: { id: string; messageType: string; targetId: string; eventId: string },
    token: string,
  ) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      select: {
        title: true,
        startAt: true,
        endAt: true,
        gameSystem: true,
        assignmentLockedAt: true,
        eventType: true,
      },
    });
    if (!event) throw new Error(`Event ${job.eventId} not found for job ${job.id}`);

    const content = buildSimpleContent(job.messageType, event);
    await discordChannelPost(token, job.targetId, { content });
  }

  // ─── PREFLIGHT (T-24h readiness pass via DM) ─────────────────────────────
  // Surfaces capacity, category, DM, backup DM, and guest warnings privately
  // to the organizer with a full day of lead time to react. This pass is
  // informational only — it must not lock ordinary participant changes
  // (rules.md §11.1).

  private async sendPreflightWarning(
    job: { id: string; eventId: string; targetId: string },
    token: string,
  ) {
    // TODO(product-feedback): Add earlier two-to-three-day staffing alerts with
    // actionable capacity totals and additional-DM estimates, not only T-24h.
    const event = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      include: {
        eventType: true,
        tables: { where: { status: { notIn: ["CANCELLED", "COMPLETED"] } } },
        participants: {
          where: { assignmentEligible: true },
          include: {
            assignments: {
              where: {
                status: { in: ["PROJECTED_SEATED", "CONFIRMED_SEATED", "ASSIGNED"] },
              },
            },
          },
        },
        rsvps: { where: { signupRole: "BACKUP_DM", status: "GOING" } },
      },
    });
    if (!event) throw new Error(`Event ${job.eventId} not found for preflight job ${job.id}`);

    const startTs = discordTs(event.startAt, "F");
    const relTs = discordTs(event.startAt, "R");

    // Category/capacity: seated vs waitlisted per track, and which tracks lack a table.
    const seatedIds = new Set(
      event.participants.flatMap((p) => p.assignments.map((a) => a.eventParticipantId)),
    );
    const byTrack = { NORMAL: { seated: 0, waitlisted: 0 }, HEROIC: { seated: 0, waitlisted: 0 }, MIXED: { seated: 0, waitlisted: 0 } };
    for (const p of event.participants) {
      const track = (p.playerCategory ?? "MIXED") as keyof typeof byTrack;
      if (!byTrack[track]) continue;
      if (seatedIds.has(p.id)) byTrack[track].seated++;
      else byTrack[track].waitlisted++;
    }
    const tablesByTrack = new Map<string, number>();
    for (const t of event.tables) {
      tablesByTrack.set(t.tableType, (tablesByTrack.get(t.tableType) ?? 0) + 1);
    }
    const w = eventWording(event.eventType, event.gameSystem);
    const trackLines = seatingLines(byTrack, tablesByTrack, w);

    // DM coverage: any table with no ambassador attached yet.
    const tablesMissingDm = event.tables.filter((t) => !t.ambassadorProfileId).length;

    // Backup DM coverage.
    const backupCount = event.rsvps.length;

    // Guest warnings: guests seated vs waitlisted (a waitlisted guest can strand its owner's party).
    const guestParticipants = event.participants.filter((p) => p.participantType === "GUEST");
    const guestWaitlisted = guestParticipants.filter((p) => !seatedIds.has(p.id)).length;

    const lockAt = computeAssignmentLockScheduledFor(event.startAt, event.assignmentLockOffsetMinutes);
    const lockTs = discordTs(lockAt, "R");

    const content =
      `🔎 **${event.title}**: 24-hour check\n` +
      `Starts ${startTs} (${relTs})\n\n` +
      (trackLines ? `**Seating**\n${trackLines}\n\n` : "") +
      (tablesMissingDm > 0 ? `⚠️ **${count(tablesMissingDm, w.group, w.groups)} without a ${w.host}.**\n\n` : "") +
      `**Backup ${w.hosts}:** ${backupCount}\n` +
      `**Guests:** ${guestParticipants.length}` +
      (guestWaitlisted > 0 ? ` (${guestWaitlisted} waitlisted)` : "") +
      `\n**Seating locks** ${lockTs}\n\n` +
      `Nothing is locked yet. You can still add ${w.groups}, find backup ${w.hosts}, or change sizes.\n` +
      `_Only you get this message._`;

    await discordDmPost(token, job.targetId, { content });
    this.logger.log(`Sent preflight warning DM to ${job.targetId} for event ${job.eventId}`);
  }

  // ─── REMINDER (T-4h organizer warning via DM) ────────────────────────────
  // Sends a private DM to the event creator — NOT to the public channel.
  // Organizer warnings must never appear in the public player channel
  // (rules.md §4.2, §12.4).  job.targetId is the creator's Discord user ID
  // (set by scheduleEventMessages with targetType=USER).

  private async sendOrganizerWarning(
    job: { id: string; eventId: string; targetId: string },
    token: string,
  ) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      include: {
        eventType: true,
        tables: { where: { status: { notIn: ["CANCELLED", "COMPLETED"] } } },
        participants: {
          where: { assignmentEligible: true },
          include: {
            assignments: {
              where: {
                status: { in: ["PROJECTED_SEATED", "CONFIRMED_SEATED", "ASSIGNED"] },
              },
            },
          },
        },
        rsvps: { where: { signupRole: "BACKUP_DM", status: "GOING" } },
      },
    });
    if (!event) throw new Error(`Event ${job.eventId} not found for reminder job ${job.id}`);

    const startTs = discordTs(event.startAt, "F");
    const relTs = discordTs(event.startAt, "R");

    // Count seated vs waitlisted per track.
    const seatedIds = new Set(
      event.participants.flatMap((p) => p.assignments.map((a) => a.eventParticipantId)),
    );
    const byTrack = { NORMAL: { seated: 0, waitlisted: 0 }, HEROIC: { seated: 0, waitlisted: 0 }, MIXED: { seated: 0, waitlisted: 0 } };
    for (const p of event.participants) {
      const track = (p.playerCategory ?? "MIXED") as keyof typeof byTrack;
      if (!byTrack[track]) continue;
      if (seatedIds.has(p.id)) byTrack[track].seated++;
      else byTrack[track].waitlisted++;
    }

    // DM coverage: which tracks have at least one table?
    const tablesByTrack = new Map<string, number>();
    for (const t of event.tables) {
      tablesByTrack.set(t.tableType, (tablesByTrack.get(t.tableType) ?? 0) + 1);
    }

    // Backup DM candidates available.
    const backupCount = event.rsvps.length;

    const lockAt = computeAssignmentLockScheduledFor(event.startAt, event.assignmentLockOffsetMinutes);
    const lockTs = discordTs(lockAt, "R");

    const w = eventWording(event.eventType, event.gameSystem);
    const trackLines = seatingLines(byTrack, tablesByTrack, w);

    const content =
      `📋 **${event.title}**: 4-hour check\n` +
      `Starts ${startTs} (${relTs})\n\n` +
      (trackLines ? `**Seating**\n${trackLines}\n\n` : "") +
      `**Backup ${w.hosts}:** ${backupCount}\n` +
      `**Seating locks** ${lockTs}\n\n` +
      `_Only you get this message._`;

    // Send as DM to the event creator (job.targetId is the creator's Discord user ID).
    await discordDmPost(token, job.targetId, { content });
    this.logger.log(`Sent organizer warning DM to ${job.targetId} for event ${job.eventId}`);
  }

  // ─── ASSIGNMENT_LOCK (T-1h: lock final assignments) ───────────────────────
  // Runs and locks assignments exactly 1 hour before event start.
  // This is a P0 requirement per rules.md §11.1, §11.2.

  private async runAssignmentLock(job: { id: string; eventId: string }) {
    this.logger.log(`Running assignment lock for event ${job.eventId} (scheduled job ${job.id})`);
    try {
      await this.events.lockAssignments(job.eventId, {
        actorDiscordId: "system",
        reason: "Automatic assignment lock at T-1h",
      });
      this.logger.log(`Assignment lock completed for event ${job.eventId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Already-locked events are not failures — idempotency is required.
      if (msg.includes("already locked")) {
        this.logger.log(`Assignment already locked for event ${job.eventId}, skipping`);
        return;
      }
      throw err;
    }
    // Per-recipient assignment notices are enqueued by lockAssignments in the
    // same transaction as the lock, so a retry of this job never loses them.
  }

  // Creates durable EventMessageJob entries for each eligible participant after
  // assignment lock. The unique constraint on (eventId, messageType, targetId)
  // makes this idempotent — calling twice does not duplicate jobs.
  // Sends a single assignment notification DM for ASSIGNMENT_SEATED/WAITLISTED jobs.
  private async sendAssignmentNotification(
    job: ClaimedJob,
    token: string,
  ): Promise<{ remoteMessageId?: string }> {
    const event = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      include: {
        eventType: true,
        tables: { include: { ambassadorProfile: { select: { displayName: true } } } },
        participants: {
          where: { discordUserId: job.targetId, participantType: "PRIMARY" },
          include: {
            assignments: {
              where: { status: { in: ["CONFIRMED_SEATED", "ASSIGNED"] } },
              select: { eventTableId: true },
            },
          },
        },
      },
    });
    if (!event) throw new SkipDeliveryError(`Event ${job.eventId} not found`);

    // Only send notices for the current committed lock revision. Legacy keys
    // (pre-F02) carry no revision and are accepted as-is.
    if (job.deliveryKey.includes(":ASSIGNMENT:")) {
      if (
        !event.assignmentLockedAt ||
        assignmentDeliveryKey(event.id, event.assignmentLockedAt, job.targetId) !== job.deliveryKey
      ) {
        throw new SkipDeliveryError("Assignment revision superseded");
      }
    }

    const participant = event.participants[0];
    if (!participant) throw new SkipDeliveryError("Recipient is no longer a participant");
    // Content follows the committed state at send time, not the type chosen at
    // enqueue time, so a later committed promotion is reported correctly.
    const tableById = new Map(event.tables.map((t) => [t.id, t]));
    const startTs = discordTs(event.startAt, "F");
    const relTs = discordTs(event.startAt, "R");

    const w = eventWording(event.eventType, event.gameSystem);
    let content: string;
    if (participant.assignments[0]?.eventTableId) {
      const table = tableById.get(participant.assignments[0].eventTableId);
      const dmLine = table?.ambassadorProfile?.displayName
        ? ` with ${w.host} **${table.ambassadorProfile.displayName}**`
        : "";
      content =
        `✅ **${event.title}**\n\n` +
        `You're at **${table?.title ?? `your ${w.group}`}**${dmLine}.\n` +
        `Starts ${startTs} (${relTs})\n\n` +
        `_The event thread has the full list._`;
    } else {
      content =
        `📋 **${event.title}**\n\n` +
        `Seating is done and you're on the waitlist.\n` +
        `Starts ${startTs} (${relTs})\n\n` +
        `If someone cancels before the start, you may still get a seat.`;
    }

    const remoteMessageId = await discordDmPost(token, job.targetId, { content, allowed_mentions: { parse: [] } });
    this.logger.log(`Sent assignment notification (${job.messageType}) to ${job.targetId} for event ${job.eventId}`);
    return { remoteMessageId };
  }

  // ─── P02 optional attendee messages ──────────────────────────────────────

  // Consent and server gate shared by confirmations and reminders. Rechecked
  // at send time, so turning DMs off wins over anything already queued.
  private async assertOptionalDmAllowed(guildId: string, discordUserId: string) {
    const [settings, preference] = await Promise.all([
      this.prisma.client.guildSettings.findUnique({ where: { guildId }, select: { attendeeDmsEnabled: true } }),
      this.prisma.client.memberNotificationPreference.findUnique({
        where: { guildId_discordUserId: { guildId, discordUserId } },
        select: { optionalDms: true },
      }),
    ]);
    if (!settings?.attendeeDmsEnabled) throw new SkipDeliveryError("Attendee DMs are off for this server");
    if (preference && !preference.optionalDms) throw new SkipDeliveryError("Recipient turned off reminder DMs");
  }

  private async sendRsvpConfirmation(job: ClaimedJob, token: string): Promise<{ remoteMessageId?: string }> {
    const event = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      select: { id: true, guildId: true, title: true, startAt: true },
    });
    if (!event) throw new SkipDeliveryError("Event no longer exists");
    if (event.startAt <= new Date()) throw new SkipDeliveryError("Event already started");

    // Only confirm the signup this job was created for: a cancel (and a later
    // re-join) makes this one stale.
    const rsvp = await this.prisma.client.rSVP.findUnique({
      where: { eventId_primaryDiscordUserId: { eventId: job.eventId, primaryDiscordUserId: job.targetId } },
      select: { status: true, signupVersion: true },
    });
    const keyed = parseRsvpConfirmationKey(job.deliveryKey);
    if (!rsvp || (rsvp.status !== "GOING" && rsvp.status !== "WAITLISTED")) {
      throw new SkipDeliveryError("Signup is no longer active");
    }
    if (keyed && keyed.signupVersion !== rsvp.signupVersion) throw new SkipDeliveryError("Signup superseded");
    await this.assertOptionalDmAllowed(event.guildId, job.targetId);

    const view = await this.events.mySignupView(job.eventId, job.targetId);
    const content = rsvpConfirmationMessage({ eventTitle: event.title, startAt: event.startAt, view });
    if (!content) throw new SkipDeliveryError("Recipient is not signed up as a player");

    const remoteMessageId = await discordDmPost(token, job.targetId, { content, allowed_mentions: { parse: [] } });
    return { remoteMessageId };
  }

  // Who is reminded: players with an active, unmuted signup; guests who are
  // Discord members (name-only guests are mentioned in their owner's
  // reminder); and people running an active table. One entry per Discord user.
  private async attendeeReminderRecipients(eventId: string) {
    const [rsvps, tables] = await Promise.all([
      this.prisma.client.rSVP.findMany({
        where: { eventId, status: { in: ["GOING", "WAITLISTED"] } },
        select: {
          primaryDiscordUserId: true,
          remindersMuted: true,
          participants: {
            where: { assignmentEligible: true },
            select: { participantType: true, discordUserId: true, displayName: true },
          },
        },
      }),
      this.prisma.client.eventTable.findMany({
        where: { eventId, status: { notIn: ["CANCELLED", "COMPLETED"] } },
        select: { title: true, ambassadorProfile: { select: { discordUserId: true } } },
      }),
    ]);

    type Entry = { kind: "PLAYER" } | { kind: "GUEST"; ownerName: string } | { kind: "HOST"; tableTitle: string };
    const recipients = new Map<string, Entry>();
    // Precedence: host, then player, then guest. Muted players get nothing,
    // even if they are also someone's guest.
    const muted = new Set(rsvps.filter((r) => r.remindersMuted).map((r) => r.primaryDiscordUserId));
    for (const table of tables) {
      const id = table.ambassadorProfile?.discordUserId;
      if (id && !recipients.has(id)) recipients.set(id, { kind: "HOST", tableTitle: table.title });
    }
    for (const rsvp of rsvps) {
      if (!rsvp.remindersMuted && !recipients.has(rsvp.primaryDiscordUserId)) {
        recipients.set(rsvp.primaryDiscordUserId, { kind: "PLAYER" });
      }
    }
    for (const rsvp of rsvps) {
      const owner = rsvp.participants.find((p) => p.participantType === "PRIMARY");
      for (const guest of rsvp.participants) {
        if (guest.participantType !== "GUEST" || !guest.discordUserId) continue;
        if (muted.has(guest.discordUserId) || recipients.has(guest.discordUserId)) continue;
        recipients.set(guest.discordUserId, { kind: "GUEST", ownerName: owner?.displayName ?? "a player" });
      }
    }
    return recipients;
  }

  private async fanOutAttendeeReminder(job: ClaimedJob): Promise<void> {
    const parsed = parseAttendeeReminderKey(job.deliveryKey);
    if (!parsed) throw new TerminalDeliveryError(`Malformed reminder key ${job.deliveryKey}`);
    const event = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      select: { guildId: true, startAt: true },
    });
    if (!event) throw new SkipDeliveryError("Event no longer exists");
    if (event.startAt.getTime() !== parsed.startAtMs) throw new SkipDeliveryError("Event was rescheduled");
    if (event.startAt <= new Date()) throw new SkipDeliveryError("Event already started");
    const settings = await this.prisma.client.guildSettings.findUnique({
      where: { guildId: event.guildId },
      select: { attendeeDmsEnabled: true },
    });
    if (!settings?.attendeeDmsEnabled) throw new SkipDeliveryError("Attendee DMs are off for this server");

    const recipients = await this.attendeeReminderRecipients(job.eventId);
    if (recipients.size === 0) return;
    const now = new Date();
    await this.prisma.client.eventMessageJob.createMany({
      data: [...recipients.keys()].map((discordUserId) => ({
        deliveryKey: attendeeReminderDeliveryKey(job.deliveryKey, discordUserId),
        eventId: job.eventId,
        messageType: "ATTENDEE_REMINDER" as const,
        targetType: "USER" as const,
        targetId: discordUserId,
        scheduledFor: now,
      })),
      skipDuplicates: true,
    });
    this.logger.log(`Queued ${recipients.size} attendee reminder(s) for event ${job.eventId}`);
  }

  private async sendAttendeeReminder(job: ClaimedJob, token: string): Promise<{ remoteMessageId?: string }> {
    const parsed = parseAttendeeReminderKey(job.deliveryKey);
    if (!parsed) throw new TerminalDeliveryError(`Malformed reminder key ${job.deliveryKey}`);
    const event = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      select: { guildId: true, title: true, startAt: true, attendeeReminderText: true },
    });
    if (!event) throw new SkipDeliveryError("Event no longer exists");
    if (event.startAt.getTime() !== parsed.startAtMs) throw new SkipDeliveryError("Event was rescheduled");
    if (event.startAt <= new Date()) throw new SkipDeliveryError("Event already started");
    await this.assertOptionalDmAllowed(event.guildId, job.targetId);

    // Recheck participation at send time: cancellation and muting win.
    const entry = (await this.attendeeReminderRecipients(job.eventId)).get(job.targetId);
    if (!entry) throw new SkipDeliveryError("Recipient is no longer participating or muted reminders");

    const recipient: ReminderRecipient =
      entry.kind === "PLAYER"
        ? { kind: "PLAYER", view: await this.events.mySignupView(job.eventId, job.targetId) }
        : entry;
    const content = attendeeReminderMessage({
      eventTitle: event.title,
      startAt: event.startAt,
      recipient,
      organizerText: event.attendeeReminderText,
    });
    if (!content) throw new SkipDeliveryError("Nothing to remind this recipient about");

    const remoteMessageId = await discordDmPost(token, job.targetId, { content, allowed_mentions: { parse: [] } });
    return { remoteMessageId };
  }

  // ─── Auto-generate series occurrences ────────────────────────────────────
  // Runs on every cron tick. Finds series where the latest non-cancelled
  // upcoming event's signup window has opened (signupOpensAt <= now) and there
  // are no events scheduled beyond it, then generates the next occurrence so
  // the signup window for the following session stays continuously open.

  private async autoGenerateSeriesOccurrences() {
    const now = new Date();

    // Find series that have at least one upcoming non-cancelled event whose
    // signup window has already opened (i.e., the series is "live").
    const seriesWithLiveEvent = await this.prisma.client.eventSeries.findMany({
      where: {
        events: {
          some: {
            status: { not: "CANCELLED" },
            startAt: { gte: now },
            signupOpensAt: { lte: now },
          },
        },
      },
      select: { id: true },
    });

    for (const s of seriesWithLiveEvent) {
      // Check whether there's already a future event beyond the current signup window.
      const futureCount = await this.prisma.client.event.count({
        where: {
          seriesId: s.id,
          status: { not: "CANCELLED" },
          startAt: { gte: now },
        },
      });

      // Generate the next occurrence only if there's exactly 1 upcoming event
      // (the current one) and no further occurrences queued.
      if (futureCount > 1) continue;

      try {
        const result = await this.series.generate(s.id, { count: 1 });
        this.logger.log(
          `Auto-generated ${result.created} occurrence(s) for series ${s.id}: ${result.events.map((e) => e.startAt.toISOString()).join(", ")}`,
        );
      } catch (err) {
        this.logger.warn({ err, seriesId: s.id }, "Failed to auto-generate series occurrence");
      }
    }
  }

  // ─── CUSTOM (T-3h backup DM consent ask) ─────────────────────────────────

  private async sendBackupDmAsk(
    job: { id: string; eventId: string; targetId: string },
    token: string,
  ) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      include: {
        eventType: true,
        tables: { where: { status: { notIn: ["CANCELLED", "COMPLETED"] } } },
        participants: {
          where: { assignmentEligible: true },
          include: {
            assignments: {
              where: { status: { in: ["PROJECTED_SEATED", "CONFIRMED_SEATED", "ASSIGNED"] } },
            },
          },
        },
        rsvps: {
          where: { signupRole: "BACKUP_DM", status: "GOING" },
          include: {
            participants: {
              where: {
                backupDmStatus: { in: ["BACKUP_AVAILABLE_AS_PLAYER", "BACKUP_ON_STANDBY"] },
              },
            },
          },
        },
      },
    });
    if (!event) throw new Error(`Event ${job.eventId} not found for backup DM ask job ${job.id}`);
    const eventCreatorId: string = event.createdByDiscordId;

    // Identify tracks that have waitlisted players but no DM table.
    const tablesByTrack = new Set(event.tables.map((t) => t.tableType));
    const seatedIds = new Set(
      event.participants.flatMap((p) => p.assignments.map((a) => a.eventParticipantId)),
    );
    const waitlistedByTrack = new Map<string, number>();
    for (const p of event.participants) {
      if (!seatedIds.has(p.id)) {
        const track = p.playerCategory ?? "MIXED";
        waitlistedByTrack.set(track, (waitlistedByTrack.get(track) ?? 0) + 1);
      }
    }

    const shortages = [...waitlistedByTrack.entries()].filter(
      ([track, count]) => count > 0 && !tablesByTrack.has(track as any),
    );

    if (shortages.length === 0) {
      this.logger.log(`Event ${job.eventId}: no DM shortage at T-3h, skipping backup DM ask`);
      return;
    }

    // Candidates in RSVP signup order — do NOT rank by history or burnout.
    // Eligibility is determined only by organizer-configured role gates; historical
    // DM data is display-only context for organizers, not an automated scoring input.
    const candidateUserIds = event.rsvps.flatMap((r) =>
      r.participants.map((p) => ({ discordUserId: r.primaryDiscordUserId, participantId: p.id })),
    );

    if (candidateUserIds.length === 0) {
      this.logger.warn(`Event ${job.eventId}: DM shortage but no available backup DM candidates`);
      return;
    }

    const startTs = discordTs(event.startAt, "F");
    const w = eventWording(event.eventType, event.gameSystem);
    const shortageDesc = shortages
      .map(([track, waiting]) => `${w.usesCategories ? `${trackName(track)}: ` : ""}${waiting} waiting`)
      .join(", ");

    // Ask all available candidates simultaneously so no candidate is skipped due to ranking.
    await Promise.all(
      candidateUserIds.map(async (candidate) => {
        const content =
          `📋 **${event.title}** needs another ${w.host}\n\n` +
          `People are waiting for a seat (${shortageDesc}). You said you could be a backup ${w.host}.\n` +
          `Starts ${startTs}\n\n` +
          `**If you say yes, you'll run a ${w.group} and give up your own seat.**`;

        const components = [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 3,
                label: `Yes, I'll run one`,
                custom_id: backupDmCustomId("accept", job.eventId, candidate.participantId),
              },
              {
                type: 2,
                style: 4,
                label: "No, keep my seat",
                custom_id: backupDmCustomId("decline", job.eventId, candidate.participantId),
              },
            ],
          },
        ];

        await discordDmPost(token, candidate.discordUserId, { content, components });
        this.logger.log(`Sent backup DM ask to ${candidate.discordUserId} for event ${job.eventId}`);
      }),
    );

    // Schedule a follow-up 1 hour later to notify the organizer if no one accepted.
    const followUpAt = new Date(Date.now() + 60 * 60 * 1000);
    await this.messageJobs.scheduleJob({
      eventId: job.eventId,
      messageType: "BACKUP_DM_FOLLOW_UP",
      targetType: "USER",
      targetId: eventCreatorId,
      scheduledFor: followUpAt,
    });
  }

  // ─── BACKUP_DM_FOLLOW_UP (T-2h: notify organizer if no one accepted) ─────

  private async sendBackupDmFollowUp(
    job: { id: string; eventId: string; targetId: string },
    token: string,
  ) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: job.eventId },
      include: {
        eventType: true,
        participants: {
          where: { signupRole: "BACKUP_DM", backupDmStatus: "BACKUP_PULLED_TO_DM" },
        },
        rsvps: {
          where: { signupRole: "BACKUP_DM", status: "GOING" },
          include: {
            participants: {
              where: { backupDmStatus: { not: "BACKUP_PULLED_TO_DM" } },
            },
          },
        },
      },
    });
    if (!event) {
      this.logger.warn(`Event ${job.eventId} not found for backup DM follow-up job ${job.id}`);
      return;
    }

    // If someone already accepted, no action needed.
    if ((event.participants as Array<{ backupDmStatus: string }>).length > 0) {
      this.logger.log(`Event ${job.eventId}: backup DM accepted, skipping follow-up`);
      return;
    }

    const startTs = discordTs(event.startAt, "F");
    const allDeclined = (event.rsvps as Array<{ participants: unknown[] }>).every(
      (r) => r.participants.length === 0,
    );

    const w = eventWording(event.eventType, event.gameSystem);
    const content = allDeclined
      ? `⚠️ **${event.title}**: no backup ${w.host}\n\n` +
        `Every backup ${w.host} said no.\n` +
        `Starts ${startTs}\n\n` +
        `To seat the people waiting, add a ${w.group} or pick a ${w.host} yourself.\n` +
        `_Only you get this message._`
      : `⏰ **${event.title}**: no backup ${w.host} yet\n\n` +
        `Nobody has said yes yet.\n` +
        `Starts ${startTs}\n\n` +
        `You may want to follow up, or pick a ${w.host} yourself.\n` +
        `_Only you get this message._`;

    await discordDmPost(token, job.targetId, { content });
    this.logger.log(`Sent backup DM follow-up to ${job.targetId} for event ${job.eventId}`);
  }
}

// ─── Seating summary helpers ──────────────────────────────────────────────

type TrackCounts = Record<string, { seated: number; waitlisted: number }>;

function trackName(track: string) {
  return track === "NORMAL" ? "Normal" : track === "HEROIC" ? "Heroic" : "Mixed";
}

function count(n: number, singular: string, plural: string) {
  return `${n} ${n === 1 ? singular : plural}`;
}

// One line per signup track. Events without Normal/Heroic signups show one line.
function seatingLines(byTrack: TrackCounts, groupsByTrack: Map<string, number>, w: EventWording) {
  return Object.entries(byTrack)
    .filter(([, v]) => v.seated + v.waitlisted > 0)
    .map(([track, v]) => {
      const groups = groupsByTrack.get(track) ?? 0;
      const warn = groups === 0 ? ` ⚠️ no ${w.host}` : "";
      const name = w.usesCategories ? `${trackName(track)}: ` : "";
      return `${name}${v.seated} seated, ${v.waitlisted} waitlisted, ${count(groups, w.group, w.groups)}${warn}`;
    })
    .join("\n");
}

// ─── Discord REST helpers ─────────────────────────────────────────────────

async function discordChannelPost(
  token: string,
  channelId: string,
  body: Record<string, unknown>,
) {
  await discordPost(token, `/channels/${channelId}/messages`, body);
}

async function discordDmPost(
  token: string,
  userId: string,
  body: Record<string, unknown>,
) {
  // Open (or reuse) a DM channel with this user.
  const dmChannel = await discordPost(token, "/users/@me/channels", {
    recipient_id: userId,
  }) as { id: string };
  const message = await discordPost(token, `/channels/${dmChannel.id}/messages`, body) as { id?: string };
  return message.id;
}

async function discordPost(
  token: string,
  path: string,
  body: Record<string, unknown>,
): Promise<unknown> {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method: "POST",
    headers: {
      authorization: `Bot ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Discord API ${response.status} (${path}): ${text.slice(0, 500)}`);
  }

  return response.text().then((t) => (t ? JSON.parse(t) : {}));
}

function discordTs(date: Date, style: "F" | "R" | "t") {
  return `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;
}

// Seating work: assignment lock, staffing checks and backup host asks.
const SEATING_JOB_TYPES = new Set(["ASSIGNMENT_LOCK", "PREFLIGHT", "REMINDER", "CUSTOM", "BACKUP_DM_FOLLOW_UP"]);

function buildSimpleContent(
  messageType: string,
  event: {
    title: string;
    startAt: Date;
    endAt: Date;
    gameSystem: string;
    assignmentLockedAt: Date | null;
    eventType: EventTypeSettings;
  },
): string {
  const wording = eventWording(event.eventType, event.gameSystem);
  switch (messageType) {
    case "PRE_EVENT":
      return wording.seated && event.assignmentLockedAt
        ? `**${event.title}** starts ${discordTs(event.startAt, "R")}. Use **My signup** on the event post to see your ${wording.group}.`
        : `**${event.title}** starts ${discordTs(event.startAt, "R")}.`;
    case "POST_EVENT":
      return `**${event.title}** has ended. Thanks for coming.`;
    default:
      return `Update for **${event.title}**.`;
  }
}

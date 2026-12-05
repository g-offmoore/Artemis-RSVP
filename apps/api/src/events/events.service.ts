import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  assignParticipantsToTables,
  checkEligibility,
  mayHost,
  eligibilityRuleSchema,
  eventCreateSchema,
  eventUpdateSchema,
  eventTypeUpdateSchema,
  guestUpdateSchema,
  rsvpCreateSchema,
  tableCreateSchema,
  tableUpdateSchema,
  type AssignmentResult,
  type EligibilityRuleInput,
  type SignupRole,
  assignmentDeliveryKey,
  buildSignupView,
  rsvpConfirmationDeliveryKey,
  eventKindPreset,
  eventWording,
} from "@artemis/domain";
import { z } from "zod";
import { AlertService } from "../common/alert.service.js";
import { MetricsService } from "../metrics/metrics.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { MessageJobsService } from "./message-jobs.service.js";
import { DiscordRoleService } from "./discord-role.service.js";
import { createEventType, resolveOwnedEventType } from "./event-type.util.js";
import { joinStatus, lockEventForCapacity, promoteWaitlist, takenSpots, usesCapacity } from "./event-capacity.js";

const attendanceInputSchema = z.object({
  actorDiscordId: z.string().min(1),
  records: z.array(
    z.object({
      eventParticipantId: z.string().min(1),
      eventTableId: z.string().min(1).optional(),
      rsvpId: z.string().min(1).optional(),
      status: z.enum(["ATTENDED", "NO_SHOW", "WALK_IN", "EXCUSED", "UNKNOWN"]),
      notes: z.string().optional(),
    }),
  ),
});

const eligibilityCheckInputSchema = z.object({
  discordUserId: z.string().min(1),
  memberDiscordRoleIds: z.array(z.string().min(1)).default([]),
  signupRole: z.enum(["PLAYER", "TABLE_DM", "BACKUP_DM", "AMBASSADOR"]),
});

const lockAssignmentsInputSchema = z.object({
  actorDiscordId: z.string().min(1),
  reason: z.string().trim().max(500).optional(),
});

const backupDmPullInputSchema = z.object({
  actorDiscordId: z.string().min(1),
  participantId: z.string().min(1),
  action: z.enum(["pull", "release", "decline"]),
  reason: z.string().trim().max(500).optional(),
});

// ─── Shared type for preloaded event data used in assignment ────────────────

type EventForAssignment = Awaited<ReturnType<EventsService["loadEventForAssignment"]>>;

// P05: settings a duplicate or template carries that create() does not take
// from callers directly.
export type EventCopyExtras = {
  assignmentLockOffsetMinutes?: number | null;
  eligibilityRules?: Array<{
    signupRole: SignupRole;
    allowedDiscordRoleIds: string[];
    requiredDiscordRoleIds: string[];
    deniedDiscordRoleIds: string[];
    requiresApproval: boolean;
  }>;
  auditAction?: string;
  source?: { eventId?: string; templateId?: string };
};

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly alerts: AlertService,
    private readonly messageJobs: MessageJobsService,
    private readonly discordRole: DiscordRoleService,
  ) {}

  async list(guildId: string) {
    if (!guildId) throw new BadRequestException("guildId is required");

    const events = await this.prisma.client.event.findMany({
      where: {
        guildId,
        status: { notIn: ["CANCELLED", "ARCHIVED"] },
        endAt: { gte: new Date() },
      },
      orderBy: { startAt: "asc" },
      take: 50,
      include: {
        participants: { where: { assignmentEligible: true } },
        tables: { where: { status: { notIn: ["CANCELLED", "COMPLETED"] } } },
      },
    });

    return events.map(({ participants, tables, ...event }) => ({
      ...event,
      tables,
      _count: { participants: participants.length, tables: tables.length },
    }));
  }

  async discordSyncFailures(guildId: string) {
    if (!guildId) throw new BadRequestException("guildId is required");

    const [
      failedRoles,
      failedThreadEvents,
      failedMessageJobs,
      failedPostLogs,
      failedMemberships,
      roleCleanupFailures,
    ] = await Promise.all([
      this.prisma.client.eventRole.findMany({
        where: {
          discordRoleId: null,
          deletedAt: null,
          failedAt: { not: null },
          event: { guildId },
        },
        include: { event: { select: { id: true, title: true, startAt: true } } },
        orderBy: { failedAt: "desc" },
        take: 50,
      }),
      this.prisma.client.event.findMany({
        where: {
          guildId,
          discordThreadId: null,
          status: { notIn: ["CANCELLED", "ARCHIVED"] },
          threadRetryCount: { gte: 1 },
        },
        select: { id: true, title: true, startAt: true, threadRetryCount: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      this.prisma.client.eventMessageJob.findMany({
        where: { status: "FAILED", event: { guildId } },
        include: { event: { select: { id: true, title: true } } },
        orderBy: { failedAt: "desc" },
        take: 50,
      }),
      this.prisma.client.auditLog.findMany({
        where: { guildId, action: "discord_post.failed" },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      // F04: users whose role/thread access could not be applied or removed.
      this.prisma.client.eventDiscordMembership.findMany({
        where: { status: "FAILED", event: { guildId } },
        include: { event: { select: { id: true, title: true, startAt: true } } },
        orderBy: { updatedAt: "desc" },
        take: 50,
      }),
      // F04: expired roles Discord refused to delete (still present in the server).
      this.prisma.client.eventRole.findMany({
        where: { deletedAt: null, cleanupAttempts: { gt: 0 }, event: { guildId } },
        include: { event: { select: { id: true, title: true, startAt: true } } },
        orderBy: { expiresAt: "desc" },
        take: 50,
      }),
    ]);

    return {
      failedRoles,
      failedThreadEvents,
      failedMessageJobs,
      failedPostLogs,
      failedMemberships,
      roleCleanupFailures,
    };
  }

  async auditLogs(eventId: string) {
    const logs = await this.prisma.client.auditLog.findMany({
      where: { eventId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return logs;
  }

  async get(id: string) {
    const event = await this.prisma.client.event.findUnique({
      where: { id },
      include: {
        eventType: true,
        tables: { include: { ambassadorProfile: true, assignments: true } },
        rsvps: { include: { participants: true } },
        participants: true,
        assignments: true,
        attendanceRecords: true,
        feedbackRequests: true,
        roles: true,
        messageJobs: { orderBy: { scheduledFor: "asc" } },
        eligibilityRules: true,
        seatingGroups: { include: { members: true } },
        auditLogs: { orderBy: { createdAt: "desc" }, take: 25 },
      },
    });

    if (!event) throw new NotFoundException("Event not found");
    return event;
  }

  // `options.occurrenceKey` is internal: only series generation sets it (F03).
  // A duplicate (seriesId, occurrenceKey) fails inside the transaction, before
  // any message jobs, roles, or Discord side effects are created.
  // `options.draft` (P05) creates a DRAFT with no jobs, role or thread; those
  // are set up by publishDraft. `options.copy` carries settings a duplicate or
  // template brings along that the public create schema does not take.
  async create(
    raw: unknown,
    options: { occurrenceKey?: string; seriesRevision?: number; draft?: boolean; copy?: EventCopyExtras } = {},
  ) {
    const input = eventCreateSchema.parse(raw);
    if (input.endAt <= input.startAt)
      throw new BadRequestException("endAt must be after startAt");
    if (input.startAt.getTime() < Date.now() - 60 * 60 * 1000) {
      throw new BadRequestException(
        "startAt must be in the future. Include the full event date and time.",
      );
    }
    if (input.signupClosesAt && input.signupClosesAt > input.startAt) {
      throw new BadRequestException("signupClosesAt must be before startAt");
    }
    if (
      input.signupOpensAt &&
      input.signupClosesAt &&
      input.signupOpensAt >= input.signupClosesAt
    ) {
      throw new BadRequestException(
        "signupOpensAt must be before signupClosesAt",
      );
    }

    const roleCleanupAt = new Date(
      input.endAt.getTime() + 14 * 24 * 60 * 60 * 1000,
    );

    // EventType + Event are created together so a failure partway through never
    // leaves an orphaned EventType row with no owning event.
    const gameSystem = input.gameSystem ?? eventKindPreset(input.eventType.kind).defaultGameSystem;
    const event = await this.prisma.client.$transaction(async (tx) => {
      const eventType = await createEventType(tx, input.guildId, input.eventType, gameSystem);
      return tx.event.create({
        data: {
          guildId: input.guildId,
          channelId: input.channelId,
          title: input.title,
          description: input.description,
          imageUrl: input.imageUrl,
          eventTypeId: eventType.id,
          gameSystem,
          capacity: input.capacity ?? null,
          startAt: input.startAt,
          endAt: input.endAt,
          signupOpensAt: input.signupOpensAt,
          signupClosesAt: input.signupClosesAt,
          roleCleanupAt,
          shortageAlertHoursBefore: input.shortageAlertHoursBefore ?? null,
          ...(input.attendeeReminderOffsetsMinutes
            ? { attendeeReminderOffsetsMinutes: input.attendeeReminderOffsetsMinutes }
            : {}),
          attendeeReminderText: input.attendeeReminderText ?? null,
          createdByDiscordId: input.createdByDiscordId,
          ...(options.draft ? { status: "DRAFT" as const } : {}),
          ...(options.copy?.assignmentLockOffsetMinutes != null
            ? { assignmentLockOffsetMinutes: options.copy.assignmentLockOffsetMinutes }
            : {}),
          ...(options.copy?.eligibilityRules?.length
            ? { eligibilityRules: { create: options.copy.eligibilityRules } }
            : {}),
          ...(input.seriesId ? { seriesId: input.seriesId } : {}),
          ...(input.seriesId && options.occurrenceKey ? { occurrenceKey: options.occurrenceKey } : {}),
          ...(input.seriesId && options.seriesRevision ? { seriesRevision: options.seriesRevision } : {}),
          auditLogs: {
            create: {
              guildId: input.guildId,
              actorDiscordId: input.createdByDiscordId,
              action: options.copy?.auditAction ?? "event.created",
              afterValue: { ...input, ...(options.copy?.source ? { copiedFrom: options.copy.source } : {}) },
            },
          },
        },
        include: { eventType: true },
      });
    });

    // Drafts get no jobs, role or thread until publishDraft.
    if (!options.draft) await this.provision(event);
    return event;
  }

  /**
   * P05: publish a DRAFT. Moves it to SCHEDULED exactly once and then sets up
   * what a normal create does (message jobs, event role, thread). Returns
   * false when the event was not a draft, so callers can publish as usual.
   */
  async publishDraft(id: string, actorDiscordId: string): Promise<boolean> {
    const moved = await this.prisma.client.event.updateMany({
      where: { id, status: "DRAFT" },
      data: { status: "SCHEDULED" },
    });
    if (moved.count === 0) return false;
    const event = await this.prisma.client.event.findUniqueOrThrow({ where: { id }, include: { eventType: true } });
    await this.prisma.client.auditLog.create({
      data: { guildId: event.guildId, eventId: id, actorDiscordId, action: "event.draft_published" },
    });
    await this.provision(event);
    return true;
  }

  // Message jobs, the temporary role and the private thread for a live event.
  private async provision(event: {
    id: string;
    guildId: string;
    channelId: string;
    title: string;
    startAt: Date;
    endAt: Date;
    createdByDiscordId: string;
    shortageAlertHoursBefore: number | null;
    assignmentLockOffsetMinutes: number | null;
    eventType: { createsTemporaryRoles: boolean };
  }) {
    // Schedule pre/post event message jobs after creation.
    await this.messageJobs.scheduleEventMessages({
      id: event.id,
      channelId: event.channelId,
      startAt: event.startAt,
      endAt: event.endAt,
      createdByDiscordId: event.createdByDiscordId,
      shortageAlertHoursBefore: event.shortageAlertHoursBefore,
      assignmentLockOffsetMinutes: event.assignmentLockOffsetMinutes,
    });

    // §12.7: Create the temporary Discord player role at event creation, not publish.
    // ensureEventRole records a pending/failed state if Discord is unavailable and
    // sends a private DM to the organizer — never silently drops the failure.
    // K01: only when the event type uses temporary roles.
    if (event.eventType.createsTemporaryRoles) void this.discordRole.ensureEventRole({
      id: event.id,
      guildId: event.guildId,
      title: event.title,
      endAt: event.endAt,
      createdByDiscordId: event.createdByDiscordId,
    }).then((result) => {
      if (!result.ok) {
        // Role failure already logged and organizer notified inside ensureEventRole.
        this.logger.warn({ eventId: event.id, error: result.error }, "Event role creation failed at event.create");
      }
    });

    // §12.7: Create the private event thread (fire-and-forget; failures logged and organizer notified).
    void this.discordRole.ensureEventThread({
      id: event.id,
      guildId: event.guildId,
      channelId: event.channelId,
      title: event.title,
      createdByDiscordId: event.createdByDiscordId,
    }).then((result) => {
      if (!result.ok) {
        this.logger.warn({ eventId: event.id, error: result.error }, "Event thread creation failed at event.create");
      }
    });
  }

  /**
   * Edit this event's own signup-option config. Copy-on-write: if the
   * underlying EventType row still predates per-event overrides and is shared
   * with other events/series, it's cloned first so this edit can never mutate
   * a sibling.
   */
  async updateEventType(id: string, raw: unknown) {
    const input = eventTypeUpdateSchema.parse(raw);
    return this.prisma.client.$transaction(async (tx) => {
      const event = await tx.event.findUnique({ where: { id }, select: { eventTypeId: true } });
      if (!event) throw new NotFoundException("Event not found");
      const owned = await resolveOwnedEventType(tx, event.eventTypeId, { kind: "event", id });
      return tx.eventType.update({ where: { id: owned.id }, data: input });
    });
  }

  // options.fromSeries: the change comes from a series "this and following"
  // edit (Q02). Any other change to an occurrence's details detaches it, so
  // later series edits leave it as staff set it.
  async update(id: string, raw: unknown, options: { fromSeries?: boolean; seriesRevision?: number } = {}) {
    const input = eventUpdateSchema.parse(raw);
    const existing = await this.prisma.client.event.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException("Event not found");

    const startAt = input.startAt ?? existing.startAt;
    const endAt = input.endAt ?? existing.endAt;
    if (endAt <= startAt)
      throw new BadRequestException("endAt must be after startAt");

    const updates: {
      title?: string;
      description?: string | null;
      imageUrl?: string | null;
      gameSystem?: string;
      capacity?: number | null;
      startAt?: Date;
      endAt?: Date;
      shortageAlertHoursBefore?: number | null;
      attendeeReminderOffsetsMinutes?: number[];
      attendeeReminderText?: string | null;
    } = {};
    if (input.title !== undefined) updates.title = input.title;
    if (input.description !== undefined)
      updates.description = input.description;
    if (input.imageUrl !== undefined) updates.imageUrl = input.imageUrl;
    if (input.gameSystem !== undefined) updates.gameSystem = input.gameSystem;
    if (input.capacity !== undefined) updates.capacity = input.capacity;
    if (input.startAt !== undefined) updates.startAt = input.startAt;
    if (input.endAt !== undefined) updates.endAt = input.endAt;
    if ("shortageAlertHoursBefore" in input) updates.shortageAlertHoursBefore = input.shortageAlertHoursBefore ?? null;
    if (input.attendeeReminderOffsetsMinutes !== undefined)
      updates.attendeeReminderOffsetsMinutes = input.attendeeReminderOffsetsMinutes;
    if (input.attendeeReminderText !== undefined) updates.attendeeReminderText = input.attendeeReminderText;

    // P04: a change calendar subscribers can see bumps the calendar revision.
    const calendarVisible = ["title", "description", "startAt", "endAt", "gameSystem"].some(
      (field) => field in updates,
    );
    const detaches =
      Boolean(existing.seriesId) &&
      !options.fromSeries &&
      !input.applyToFuture &&
      ["title", "description", "imageUrl", "gameSystem", "capacity", "startAt", "endAt"].some((field) => field in updates);
    const event = await this.prisma.client.event.update({
      where: { id },
      data: {
        ...updates,
        ...(calendarVisible ? { calendarSequence: { increment: 1 } } : {}),
        ...(detaches ? { seriesDetached: true } : {}),
        ...(options.seriesRevision ? { seriesRevision: options.seriesRevision } : {}),
        auditLogs: {
          create: {
            guildId: existing.guildId,
            actorDiscordId: input.actorDiscordId,
            action: "event.updated",
            afterValue: updates,
          },
        },
      },
    });

    // K01: a larger capacity lets people off the waitlist. A smaller one never
    // removes anyone; it only stops new people getting a spot.
    if ("capacity" in updates) {
      const withType = await this.prisma.client.event.findUnique({
        where: { id },
        include: { eventType: { select: { requiresTableAssignment: true, usesWaitlist: true } } },
      });
      if (withType && usesCapacity(withType)) {
        await this.prisma.client.$transaction((tx) => this.promoteWaitlistIn(tx, withType));
      }
    }

    // Reschedule pending message jobs if time or alert offset changed.
    if (
      input.startAt !== undefined ||
      input.endAt !== undefined ||
      "shortageAlertHoursBefore" in input ||
      input.attendeeReminderOffsetsMinutes !== undefined
    ) {
      await this.messageJobs.rescheduleEventMessages({
        id: event.id,
        channelId: event.channelId,
        startAt: event.startAt,
        endAt: event.endAt,
        createdByDiscordId: existing.createdByDiscordId,
        shortageAlertHoursBefore: event.shortageAlertHoursBefore,
        assignmentLockOffsetMinutes: event.assignmentLockOffsetMinutes,
        attendeeReminderOffsetsMinutes: event.attendeeReminderOffsetsMinutes,
      });
    }

    // applyToFuture: propagate non-time updates to all future occurrences in the same series.
    if (input.applyToFuture && existing.seriesId) {
      const futureUpdates: { title?: string; description?: string | null; imageUrl?: string | null; gameSystem?: string } = {};
      if (input.title !== undefined) futureUpdates.title = input.title;
      if (input.description !== undefined) futureUpdates.description = input.description;
      if (input.imageUrl !== undefined) futureUpdates.imageUrl = input.imageUrl;
      if (input.gameSystem !== undefined) futureUpdates.gameSystem = input.gameSystem;

      if (Object.keys(futureUpdates).length > 0) {
        await this.prisma.client.event.updateMany({
          where: {
            seriesId: existing.seriesId,
            id: { not: id },
            startAt: { gte: existing.startAt },
            status: { not: "CANCELLED" },
            // Q02: occurrences staff edited on their own keep their details.
            seriesDetached: false,
          },
          data: futureUpdates,
        });
      }
    }

    return event;
  }

  async cancel(id: string, actorDiscordId: string) {
    const existing = await this.prisma.client.event.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException("Event not found");

    const event = await this.prisma.client.event.update({
      where: { id },
      data: {
        status: "CANCELLED",
        // P04: calendar apps see the cancellation as a newer revision.
        calendarSequence: { increment: 1 },
        auditLogs: {
          create: {
            guildId: existing.guildId,
            actorDiscordId,
            action: "event.cancelled",
            reasonCode: "event_cancelled",
            beforeValue: { status: existing.status },
            afterValue: { status: "CANCELLED" },
          },
        },
      },
    });

    // Cancel all pending message jobs for the cancelled event.
    await this.messageJobs.cancelEventMessages(id);

    return event;
  }

  // ─── Eligibility ──────────────────────────────────────────────────────────

  async checkSignupEligibility(eventId: string, raw: unknown) {
    const input = eligibilityCheckInputSchema.parse(raw);
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      include: {
        eligibilityRules: {
          where: { signupRole: input.signupRole as SignupRole },
        },
      },
    });
    if (!event) throw new NotFoundException("Event not found");

    const rule = event.eligibilityRules[0] ?? null;
    // TODO(product-feedback): requiresApproval is currently surfaced as a flag,
    // but there is no organizer approval queue/workflow yet.
    return checkEligibility(rule, input.memberDiscordRoleIds);
  }

  async listEligibilityRules(eventId: string) {
    const event = await this.prisma.client.event.findUnique({ where: { id: eventId } });
    if (!event) throw new NotFoundException("Event not found");
    return this.prisma.client.eventEligibilityRule.findMany({
      where: { eventId },
      orderBy: { signupRole: "asc" },
    });
  }

  async upsertEligibilityRule(eventId: string, raw: unknown) {
    const input = eligibilityRuleSchema.parse({ ...((raw as object) ?? {}), eventId }) as EligibilityRuleInput;
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
    });
    if (!event) throw new NotFoundException("Event not found");

    const rule = await this.prisma.client.eventEligibilityRule.upsert({
      where: { eventId_signupRole: { eventId, signupRole: input.signupRole } },
      create: {
        eventId,
        signupRole: input.signupRole,
        allowedDiscordRoleIds: input.allowedDiscordRoleIds,
        requiredDiscordRoleIds: input.requiredDiscordRoleIds,
        deniedDiscordRoleIds: input.deniedDiscordRoleIds,
        requiresApproval: input.requiresApproval,
      },
      update: {
        allowedDiscordRoleIds: input.allowedDiscordRoleIds,
        requiredDiscordRoleIds: input.requiredDiscordRoleIds,
        deniedDiscordRoleIds: input.deniedDiscordRoleIds,
        requiresApproval: input.requiresApproval,
      },
    });

    await this.prisma.client.auditLog.create({
      data: {
        guildId: event.guildId,
        eventId,
        actorDiscordId: "system",
        action: "eligibility_rule.upserted",
        afterValue: input,
      },
    });

    return rule;
  }

  // ─── RSVP ─────────────────────────────────────────────────────────────────

  async rsvp(eventId: string, raw: unknown) {
    const input = rsvpCreateSchema.parse(raw);
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      include: {
        eventType: true,
        eligibilityRules: {
          where: { signupRole: input.signupRole },
        },
      },
    });
    if (!event) throw new NotFoundException("Event not found");
    if (event.status === "CANCELLED") throw new ForbiddenException("This event has been cancelled.");
    if (event.status === "DRAFT") throw new ForbiddenException("This event isn't open for signups yet.");
    // K01: switches are enforced here, not just hidden in the UI.
    const wording = eventWording(event.eventType, event.gameSystem);
    if (!wording.takesSignups) throw new ForbiddenException("This event doesn't take signups.");
    if (input.signupRole === "TABLE_DM" && !wording.hostsEnabled) {
      throw new ForbiddenException(`This event doesn't take ${wording.host} signups.`);
    }
    if (input.signupRole === "BACKUP_DM" && !(wording.hostsEnabled && wording.seated)) {
      throw new ForbiddenException(`This event doesn't use backup ${wording.hosts}.`);
    }
    checkRegistrationWindow(event);
    const guildSettings = await this.prisma.client.guildSettings.findUnique({
      where: { guildId: event.guildId },
      select: { attendeeDmsEnabled: true, ambassadorRoleIds: true },
    });

    // TODO(product-feedback): RSVP inputs are fixed. Replace with configurable
    // per-event/series questions for systems, categories, campaign intent,
    // apprentice GM availability, and no-preference choices.

    // Server-side eligibility enforcement.
    const memberRoleIds =
      Array.isArray((raw as Record<string, unknown>)?.memberDiscordRoleIds)
        ? ((raw as Record<string, unknown>).memberDiscordRoleIds as string[])
        : [];
    const rule = event.eligibilityRules[0] ?? null;
    const eligibility = checkEligibility(rule, memberRoleIds);
    if (!eligibility.eligible) {
      throw new ForbiddenException(eligibility.reason);
    }
    if (input.signupRole === "BACKUP_DM" && !mayHost(guildSettings?.ambassadorRoleIds, memberRoleIds)) {
      throw new ForbiddenException(
        `Only people with one of this server's ${wording.host} roles can be a backup ${wording.host}. Ask a server admin if you should have one.`,
      );
    }

    const selectedCategory = wording.usesCategories ? input.selectedCategory : ("MIXED" as const);

    const result = await this.prisma.client.$transaction(async (tx) => {
      // Enforce RSVP role exclusivity (rules.md §4.1, §5.3, §7.2):
      // Active DM/GM and Player/BackupDM registrations are mutually exclusive.
      const existingRsvp = await tx.rSVP.findUnique({
        where: {
          eventId_primaryDiscordUserId: {
            eventId,
            primaryDiscordUserId: input.discordUserId,
          },
        },
      });
      if (existingRsvp?.status === "REMOVED") {
        throw new ForbiddenException(
          "Staff removed your signup for this event. Contact staff if you think this is a mistake.",
        );
      }
      if (existingRsvp && existingRsvp.status !== "CANCELLED") {
        const incomingIsPlayer = input.signupRole === "PLAYER" || input.signupRole === "BACKUP_DM";
        const existingIsDm = existingRsvp.signupRole === "TABLE_DM";
        const incomingIsDm = input.signupRole === "TABLE_DM";
        const existingIsPlayer = existingRsvp.signupRole === "PLAYER" || existingRsvp.signupRole === "BACKUP_DM";

        if (incomingIsPlayer && existingIsDm) {
          throw new ForbiddenException(
            `You're a ${wording.host} for this event, so you can't also sign up as a ${wording.attendee.toLowerCase()}.`,
          );
        }
        if (incomingIsDm && existingIsPlayer) {
          throw new ForbiddenException(
            `You're signed up as a ${wording.attendee.toLowerCase()}. Cancel that first to become a ${wording.host}.`,
          );
        }
      }

      // K01: without table seating, a capacity decides who gets a spot. An
      // active signup keeps its status; a new or returning one is placed now.
      const joining = !existingRsvp || existingRsvp.status === "CANCELLED";
      let rsvpStatus: "GOING" | "WAITLISTED" = existingRsvp?.status === "WAITLISTED" ? "WAITLISTED" : "GOING";
      if (joining && usesCapacity(event)) {
        await lockEventForCapacity(tx, eventId);
        rsvpStatus = await joinStatus(tx, event, input.discordUserId, 1);
      }

      const profile = await tx.playerProfile.upsert({
        where: {
          guildId_discordUserId: {
            guildId: event.guildId,
            discordUserId: input.discordUserId,
          },
        },
        create: {
          guildId: event.guildId,
          discordUserId: input.discordUserId,
          displayName: input.displayName,
          defaultCategory: selectedCategory,
        },
        update: {
          displayName: input.displayName,
          roleDetectedCategory: selectedCategory,
        },
      });

      const rsvp = await tx.rSVP.upsert({
        where: {
          eventId_primaryDiscordUserId: {
            eventId,
            primaryDiscordUserId: input.discordUserId,
          },
        },
        create: {
          eventId,
          primaryDiscordUserId: input.discordUserId,
          playerProfileId: profile.id,
          selectedCategory,
          signupRole: input.signupRole,
          status: rsvpStatus,
          partyKey: input.discordUserId,
          source: input.source,
        },
        update: {
          selectedCategory,
          signupRole: input.signupRole,
          status: rsvpStatus,
          // A cancelled signup coming back is a new signup (P02 confirmation).
          ...(existingRsvp?.status === "CANCELLED" ? { signupVersion: { increment: 1 } } : {}),
        },
      });

      // P02: confirm a new signup by DM, committed with the signup itself.
      // Re-clicking Join on an active signup or changing backup availability
      // does not send another one. Dispatch rechecks consent and participation.
      const isNewSignup = !existingRsvp || existingRsvp.status === "CANCELLED";
      if (isNewSignup && guildSettings?.attendeeDmsEnabled) {
        await tx.eventMessageJob.createMany({
          data: [
            {
              deliveryKey: rsvpConfirmationDeliveryKey(eventId, input.discordUserId, rsvp.signupVersion),
              eventId,
              messageType: "RSVP_CONFIRMATION",
              targetType: "USER",
              targetId: input.discordUserId,
              scheduledFor: new Date(),
            },
          ],
          skipDuplicates: true,
        });
      }

      const backupDmStatus =
        input.signupRole === "BACKUP_DM"
          ? ("BACKUP_AVAILABLE_AS_PLAYER" as const)
          : undefined;

      const primary = await tx.eventParticipant.upsert({
        where: { id: `${eventId}:${input.discordUserId}:primary` },
        create: {
          id: `${eventId}:${input.discordUserId}:primary`,
          eventId,
          rsvpId: rsvp.id,
          playerProfileId: profile.id,
          participantType: "PRIMARY",
          signupRole: input.signupRole,
          backupDmStatus,
          discordUserId: input.discordUserId,
          displayName: input.displayName,
          playerCategory: selectedCategory,
          partyKey: input.discordUserId,
          createdByDiscordId: input.discordUserId,
        },
        update: {
          displayName: input.displayName,
          playerCategory: selectedCategory,
          signupRole: input.signupRole,
          backupDmStatus: backupDmStatus ?? (input.signupRole === "PLAYER" ? null : undefined),
          confirmationStatus: "UNKNOWN",
          assignmentEligible: true,
          attendanceEligible: true,
        },
      });

      await tx.auditLog.create({
        data: {
          guildId: event.guildId,
          eventId,
          actorDiscordId: input.discordUserId,
          action: "rsvp.upserted",
          afterValue: {
            rsvpId: rsvp.id,
            participantId: primary.id,
            selectedCategory,
            signupRole: input.signupRole,
          },
        },
      });

      return tx.rSVP.findUnique({
        where: { id: rsvp.id },
        include: { participants: true },
      });
    });

    // §12.7 / F04: record desired Discord access (event role + private thread)
    // and apply it in the background. Failures are tracked for retry and staff
    // repair; the RSVP itself always succeeds.
    void this.discordRole.syncMembership(eventId, input.discordUserId);

    return result;
  }

  async updateGuests(eventId: string, discordUserId: string, raw: unknown) {
    const input = guestUpdateSchema.parse({
      ...(typeof raw === "object" && raw ? raw : {}),
      discordUserId,
    });
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      include: { eventType: true },
    });
    if (!event) throw new NotFoundException("Event not found");
    if (event.status === "CANCELLED") throw new ForbiddenException("This event has been cancelled.");
    if (!event.eventType.allowsGuests) throw new ForbiddenException("This event does not allow guests.");
    checkRegistrationWindow(event);
    if (!event.eventType.allowsNameOnlyWalkIns && input.guests.some((g) => !g.discordUserId)) {
      throw new BadRequestException("Guests for this event need a Discord account.");
    }
    if (input.guests.length > event.eventType.maxGuestsPerRsvp) {
      throw new BadRequestException(
        `This event allows at most ${event.eventType.maxGuestsPerRsvp} guests`,
      );
    }

    const rsvp = await this.prisma.client.rSVP.findUnique({
      where: {
        eventId_primaryDiscordUserId: {
          eventId,
          primaryDiscordUserId: discordUserId,
        },
      },
      include: { participants: true },
    });
    if (!rsvp) throw new NotFoundException("RSVP not found");

    const result = await this.prisma.client.$transaction(async (tx) => {
      // K01: guests take spots too. Someone on the waitlist may list guests;
      // they all need room when the party is moved off the waitlist.
      const capped = usesCapacity(event) ? event : null;
      if (capped && rsvp.status === "GOING") {
        await lockEventForCapacity(tx, eventId);
        const taken = await takenSpots(tx, eventId, discordUserId);
        const free = capped.capacity - taken - 1;
        if (input.guests.length > free) {
          throw new ConflictException(
            free <= 0 ? "There's no room for guests right now." : `There's room for ${free} more right now.`,
          );
        }
      }
      await tx.eventParticipant.deleteMany({
        where: { eventId, rsvpId: rsvp.id, participantType: "GUEST" },
      });

      for (const guest of input.guests) {
        const guestProfile = guest.discordUserId
          ? await tx.playerProfile.upsert({
              where: {
                guildId_discordUserId: {
                  guildId: event.guildId,
                  discordUserId: guest.discordUserId,
                },
              },
              create: {
                guildId: event.guildId,
                discordUserId: guest.discordUserId,
                displayName: guest.displayName,
              },
              update: { displayName: guest.displayName },
            })
          : null;

        await tx.eventParticipant.create({
          data: {
            eventId,
            rsvpId: rsvp.id,
            playerProfileId: guestProfile?.id,
            participantType: "GUEST",
            discordUserId: guest.discordUserId,
            enteredName: guest.discordUserId ? undefined : guest.displayName,
            displayName: guest.displayName,
            playerCategory: rsvp.selectedCategory,
            partyKey: rsvp.partyKey,
            partyOwnerParticipantId: `${eventId}:${discordUserId}:primary`,
            feedbackEligible: Boolean(guest.discordUserId),
            messageEligible: Boolean(guest.discordUserId),
            roleEligible: Boolean(guest.discordUserId),
            createdByDiscordId: discordUserId,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          guildId: event.guildId,
          eventId,
          actorDiscordId: discordUserId,
          action: "rsvp.guests.updated",
          afterValue: { guestCount: input.guests.length },
        },
      });

      // Fewer guests can free spots for people waiting.
      if (capped) await this.promoteWaitlistIn(tx, capped);

      return tx.rSVP.findUnique({
        where: { id: rsvp.id },
        include: { participants: true },
      });
    });
    return result;
  }

  // K01: seating runs only for event types that seat people at groups.
  private async requireSeating(eventId: string) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      select: { gameSystem: true, eventType: true },
    });
    if (!event) throw new NotFoundException("Event not found");
    const wording = eventWording(event.eventType, event.gameSystem);
    if (!wording.seated) {
      throw new BadRequestException(`This event doesn't assign people to ${wording.groups}.`);
    }
  }

  // K01: fill free spots from the waitlist and give promoted people access.
  private async promoteWaitlistIn(
    tx: Parameters<Parameters<PrismaService["client"]["$transaction"]>[0]>[0],
    event: Parameters<typeof promoteWaitlist>[1],
  ) {
    await lockEventForCapacity(tx, event.id);
    const settings = await tx.guildSettings.findUnique({
      where: { guildId: event.guildId },
      select: { attendeeDmsEnabled: true },
    });
    const promoted = await promoteWaitlist(tx, event, { confirmations: Boolean(settings?.attendeeDmsEnabled) });
    for (const userId of promoted) void this.discordRole.syncMembership(event.id, userId);
    return promoted;
  }

  // P01: the actor's own signup, projected for player-facing surfaces. Only the
  // actor's registration, guests, released assignment and allowed next actions
  // are returned; no other participant, preference or staffing data.
  async mySignupView(eventId: string, discordUserId: string) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      include: { eventType: true },
    });
    if (!event) throw new NotFoundException("Event not found");

    const [rsvp, hostedTable, guildSettings, memberPreference] = await Promise.all([
      this.prisma.client.rSVP.findUnique({
        where: { eventId_primaryDiscordUserId: { eventId, primaryDiscordUserId: discordUserId } },
        include: { participants: true },
      }),
      this.prisma.client.eventTable.findFirst({
        where: {
          eventId,
          status: { notIn: ["CANCELLED", "COMPLETED"] },
          ambassadorProfile: { discordUserId },
        },
        select: { title: true, tableType: true, softCap: true, hardCap: true },
      }),
      this.prisma.client.guildSettings.findUnique({
        where: { guildId: event.guildId },
        select: { attendeeDmsEnabled: true },
      }),
      this.prisma.client.memberNotificationPreference.findUnique({
        where: { guildId_discordUserId: { guildId: event.guildId, discordUserId } },
      }),
    ]);

    const primary = rsvp?.participants.find((p) => p.participantType === "PRIMARY") ?? null;
    const guests = (rsvp?.participants ?? []).filter(
      (p) => p.participantType === "GUEST" && p.assignmentEligible,
    );

    // Assignments are only read once released; projected seats never leave the API.
    const assignment =
      event.assignmentLockedAt && primary
        ? await this.prisma.client.assignment.findFirst({
            where: {
              eventId,
              eventParticipantId: primary.id,
              status: { in: ["CONFIRMED_SEATED", "CONFIRMED_WAITLISTED", "ASSIGNED", "WAITLISTED"] },
            },
            orderBy: { updatedAt: "desc" },
            include: { eventTable: { select: { title: true } } },
          })
        : null;

    return buildSignupView({
      now: new Date(),
      event: {
        id: event.id,
        status: event.status,
        gameSystem: event.gameSystem,
        startAt: event.startAt,
        signupOpensAt: event.signupOpensAt,
        signupClosesAt: event.signupClosesAt,
        assignmentLockedAt: event.assignmentLockedAt,
        assignmentLockOffsetMinutes: event.assignmentLockOffsetMinutes,
        allowsGuests: event.eventType.allowsGuests,
        eventType: event.eventType,
      },
      rsvp: rsvp
        ? { status: rsvp.status, signupRole: rsvp.signupRole, selectedCategory: rsvp.selectedCategory }
        : null,
      primary: primary ? { backupDmStatus: primary.backupDmStatus } : null,
      guests: guests.map((g) => ({ displayName: g.displayName })),
      hostedTable,
      assignment: assignment
        ? { status: assignment.status, tableTitle: assignment.eventTable?.title ?? null }
        : null,
      notifications: {
        available: Boolean(guildSettings?.attendeeDmsEnabled),
        optionalDms: memberPreference?.optionalDms ?? true,
        eventMuted: rsvp?.remindersMuted ?? false,
      },
    });
  }

  // P02: the actor's own notification choices. `eventMuted` applies to this
  // event's reminders; `optionalDms` to confirmations and reminders across the
  // server. Committed status changes (assignments) are not affected.
  async updateMyNotifications(eventId: string, discordUserId: string, raw: unknown) {
    const input = z
      .object({ eventMuted: z.boolean().optional(), optionalDms: z.boolean().optional() })
      .parse(raw);
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      select: { id: true, guildId: true },
    });
    if (!event) throw new NotFoundException("Event not found");

    if (input.eventMuted !== undefined) {
      const updated = await this.prisma.client.rSVP.updateMany({
        where: { eventId, primaryDiscordUserId: discordUserId, status: { in: ["GOING", "WAITLISTED"] } },
        data: { remindersMuted: input.eventMuted },
      });
      if (updated.count === 0) throw new NotFoundException("You don't have an active signup for this event.");
      if (input.eventMuted) {
        await this.messageJobs.cancelOptionalDeliveries(eventId, discordUserId, ["ATTENDEE_REMINDER"]);
      }
    }
    if (input.optionalDms !== undefined) {
      await this.prisma.client.memberNotificationPreference.upsert({
        where: { guildId_discordUserId: { guildId: event.guildId, discordUserId } },
        create: { guildId: event.guildId, discordUserId, optionalDms: input.optionalDms },
        update: { optionalDms: input.optionalDms },
      });
    }
    await this.prisma.client.auditLog.create({
      data: {
        guildId: event.guildId,
        eventId,
        actorDiscordId: discordUserId,
        action: "notifications.updated",
        afterValue: input,
      },
    });
    return this.mySignupView(eventId, discordUserId);
  }

  async cancelRsvp(eventId: string, discordUserId: string) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      include: { eventType: { select: { requiresTableAssignment: true, usesWaitlist: true } } },
    });
    if (!event) throw new NotFoundException("Event not found");

    // TODO(product-feedback): Automatically rerun assignments, promote
    // waitlisted users, notify affected users, and refresh Discord displays when
    // an RSVP is cancelled.

    const rsvp = await this.prisma.client.rSVP.update({
      where: {
        eventId_primaryDiscordUserId: {
          eventId,
          primaryDiscordUserId: discordUserId,
        },
      },
      data: {
        status: "CANCELLED",
        participants: {
          updateMany: {
            where: {},
            data: { assignmentEligible: false, attendanceEligible: false },
          },
        },
        event: {
          update: {
            auditLogs: {
              create: {
                guildId: event.guildId,
                actorDiscordId: discordUserId,
                action: "rsvp.cancelled",
                afterValue: { discordUserId },
              },
            },
          },
        },
      },
    });

    // P02: a cancelled signup gets no pending confirmation or reminder.
    // Dispatch rechecks participation too, so a job already claimed is skipped.
    await this.messageJobs.cancelOptionalDeliveries(eventId, discordUserId);

    // K01: a freed spot goes to the next person waiting.
    if (usesCapacity(event)) {
      const capped = event;
      await this.prisma.client.$transaction((tx) => this.promoteWaitlistIn(tx, capped));
    }

    // §12.7 / F04: revoke Discord access unless the user still has another
    // reason for it (for example hosting a table). Cancel always succeeds.
    void this.discordRole.syncMembership(eventId, discordUserId);

    return rsvp;
  }

  // ─── Tables ───────────────────────────────────────────────────────────────

  async createTable(eventId: string, raw: unknown) {
    const input = tableCreateSchema.parse(raw);
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      include: {
        eventType: true,
        eligibilityRules: {
          where: { signupRole: "TABLE_DM" },
        },
      },
    });
    if (!event) throw new NotFoundException("Event not found");
    if (event.status === "CANCELLED") throw new ForbiddenException("This event has been cancelled.");
    const wording = eventWording(event.eventType, event.gameSystem);
    if (!wording.hostsEnabled) {
      throw new ForbiddenException(`This event doesn't take ${wording.host} signups.`);
    }
    checkRegistrationWindow(event);

    // TODO(product-feedback): This is occurrence-specific table registration,
    // but it still lacks configured per-system defaults and authorized
    // per-occurrence overrides for the DM's chosen system/category/campaign.

    const memberRoleIds =
      Array.isArray((raw as Record<string, unknown>)?.memberDiscordRoleIds)
        ? ((raw as Record<string, unknown>).memberDiscordRoleIds as string[])
        : [];
    const rule = event.eligibilityRules[0] ?? null;
    const eligibility = checkEligibility(rule, memberRoleIds);
    if (!eligibility.eligible) {
      throw new ForbiddenException(eligibility.reason);
    }
    // Server-wide host roles (Settings > Ambassador roles). Staff adding a
    // group from the dashboard (actorDiscordId set) pick the host themselves,
    // so only self-service signups from Discord are checked.
    if (!input.actorDiscordId) {
      const hostRoles = await this.prisma.client.guildSettings.findUnique({
        where: { guildId: event.guildId },
        select: { ambassadorRoleIds: true },
      });
      if (!mayHost(hostRoles?.ambassadorRoleIds, memberRoleIds)) {
        throw new ForbiddenException(
          `Only people with one of this server's ${wording.host} roles can run a ${wording.group}. Ask a server admin if you should have one.`,
        );
      }
    }

    // Enforce DM/Player exclusivity (rules.md §4.1, §5.3, §7.2):
    // A user who already has an active player RSVP cannot register as TABLE_DM.
    const existingPlayerRsvp = await this.prisma.client.rSVP.findUnique({
      where: {
        eventId_primaryDiscordUserId: {
          eventId,
          primaryDiscordUserId: input.ambassadorDiscordId,
        },
      },
    });
    if (existingPlayerRsvp && existingPlayerRsvp.status !== "CANCELLED") {
      // BACKUP_DM may register a table — they are eligible to convert to active DM.
      // Only a pure PLAYER RSVP (no DM intent) conflicts with TABLE_DM registration.
      if (existingPlayerRsvp.signupRole === "PLAYER") {
        const forSomeoneElse = input.actorDiscordId && input.actorDiscordId !== input.ambassadorDiscordId;
        throw new ForbiddenException(
          forSomeoneElse
            ? `${input.ambassadorDisplayName ?? "That person"} is signed up as a ${wording.attendee.toLowerCase()} for this event, so they can't also be a ${wording.host}.`
            : `You're signed up as a ${wording.attendee.toLowerCase()} for this event, so you can't also be a ${wording.host}.`,
        );
      }
    }

    const tableType = wording.usesCategories ? input.tableType : ("MIXED" as const);
    const effectiveInput = { ...input, tableType };

    const ambassador = await this.prisma.client.ambassadorProfile.upsert({
      where: {
        guildId_discordUserId: {
          guildId: event.guildId,
          discordUserId: input.ambassadorDiscordId,
        },
      },
      create: {
        guildId: event.guildId,
        discordUserId: input.ambassadorDiscordId,
        displayName: input.ambassadorDisplayName ?? input.ambassadorDiscordId,
        defaultTableType: tableType,
        defaultSoftCap: input.softCap,
        defaultHardCap: input.hardCap,
      },
      update: {
        active: true,
        displayName: input.ambassadorDisplayName ?? undefined,
      },
    });

    // TODO(product-feedback): Capacity changes from table/DM signup should
    // refresh draft assignments before lock and trigger waitlist promotion,
    // user notifications, and Discord post refresh after committed assignments.
    const savedTable = await this.prisma.client.$transaction(async (tx) => {
      const data = {
        title: input.title ?? `${ambassador.displayName}'s Table`,
        tableType,
        softCap: input.softCap,
        hardCap: input.hardCap,
        description: input.description,
      };
      const existing = await tx.eventTable.findFirst({
        where: {
          eventId,
          ambassadorProfileId: ambassador.id,
          status: { not: "CANCELLED" },
        },
      });
      if (existing && input.ifHostHasTable === "reject") {
        throw new ConflictException(
          `${ambassador.displayName} already runs ${existing.title} at this event. Pick a different ${wording.host}.`,
        );
      }
      const table = existing
        ? await tx.eventTable.update({ where: { id: existing.id }, data })
        : await tx.eventTable.create({
            data: { eventId, ambassadorProfileId: ambassador.id, ...data },
          });

      await tx.auditLog.create({
        data: {
          guildId: event.guildId,
          eventId,
          actorDiscordId: input.actorDiscordId ?? input.ambassadorDiscordId,
          action: existing ? "table.updated" : "table.created",
          afterValue: effectiveInput,
        },
      });

      return table;
    });

    // F04: table hosts get the event role and thread access too.
    void this.discordRole.syncMembership(eventId, input.ambassadorDiscordId);
    return savedTable;
  }

  // Staff change a table's name or size (Discord "Manage event" card). Seats
  // already given out stay; the next seating run uses the new size.
  async updateTable(eventId: string, tableId: string, raw: unknown) {
    const input = tableUpdateSchema.parse(raw);
    const table = await this.prisma.client.eventTable.findFirst({
      where: { id: tableId, eventId, status: { not: "CANCELLED" } },
      include: { event: { select: { guildId: true, status: true } } },
    });
    if (!table) throw new NotFoundException("That table isn't part of this event any more.");
    if (table.event.status === "CANCELLED") throw new ForbiddenException("This event has been cancelled.");

    const softCap = input.softCap ?? table.softCap;
    const hardCap = input.hardCap ?? table.hardCap;
    if (hardCap < softCap) {
      throw new BadRequestException("Maximum size must be at least the preferred size.");
    }
    const data = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      softCap,
      hardCap,
    };
    return this.prisma.client.$transaction(async (tx) => {
      const updated = await tx.eventTable.update({ where: { id: table.id }, data });
      await tx.auditLog.create({
        data: {
          guildId: table.event.guildId,
          eventId,
          actorDiscordId: input.actorDiscordId,
          action: "table.updated",
          beforeValue: { title: table.title, softCap: table.softCap, hardCap: table.hardCap },
          afterValue: data,
        },
      });
      return updated;
    });
  }

  // ─── Assignment ───────────────────────────────────────────────────────────

  // Load all data needed to run the assignment engine for an event.
  private async loadEventForAssignment(eventId: string) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      include: {
        tables: { include: { assignments: true } },
        participants: { include: { assignments: true, rsvp: { select: { campaignId: true } } } },
        seatingGroups: { include: { members: true } },
      },
    });
    if (!event) throw new NotFoundException("Event not found");

    const preferences = await this.prisma.client.eventSignupPreference.findMany(
      { where: { eventId } },
    );

    return { ...event, preferences };
  }

  // Translate loaded event data into AssignmentParticipant / AssignmentTable
  // shapes and run the engine.  Does NOT write to the database.
  private computeAssignments(
    event: EventForAssignment,
  ): AssignmentResult {
    const { participants, tables, preferences, seatingGroups } = event;

    // Build discordUserId → participantId map for preference resolution.
    const participantByUser = new Map<string, string>(
      participants
        .filter((p) => p.discordUserId)
        .map((p) => [p.discordUserId!, p.id]),
    );

    // Build per-participant avoid/prefer maps from EventSignupPreference rows.
    // Avoid DM: targetUserId stores the table ID (callers must use table ID).
    const avoidParticipantMap = new Map<string, string[]>();
    const avoidTableMap = new Map<string, string[]>();
    const preferTableMap = new Map<string, string[]>();

    for (const pref of preferences) {
      const sourcePid = participantByUser.get(pref.userId);
      if (!sourcePid) continue;

      if (pref.preferenceType === "AVOID_PLAYER" && pref.targetUserId) {
        const targetPid = participantByUser.get(pref.targetUserId);
        if (targetPid) {
          const arr = avoidParticipantMap.get(sourcePid) ?? [];
          arr.push(targetPid);
          avoidParticipantMap.set(sourcePid, arr);
        }
      }
      if (pref.preferenceType === "AVOID_DM" && pref.targetUserId) {
        const matchedTable = tables.find((t) => t.id === pref.targetUserId);
        if (matchedTable) {
          const arr = avoidTableMap.get(sourcePid) ?? [];
          arr.push(matchedTable.id);
          avoidTableMap.set(sourcePid, arr);
        }
      }
      if (pref.preferenceType === "PREFER_DM" && pref.targetUserId) {
        const matchedTable = tables.find((t) => t.id === pref.targetUserId);
        if (matchedTable) {
          const arr = preferTableMap.get(sourcePid) ?? [];
          arr.push(matchedTable.id);
          preferTableMap.set(sourcePid, arr);
        }
      }
      // TODO(product-feedback): PREFER_PLAYER is stored but not converted into
      // seating behavior, and preferences cannot yet target persistent table,
      // game system, or play category. Campaign continuity currently comes from
      // RSVP campaignId rather than EventSignupPreference.
    }

    // Build a partyKey override for DO_NOT_SPLIT seating groups.
    // Accepted members of a DO_NOT_SPLIT group all share the groupId as
    // their partyKey, making the assignment engine seat them together or
    // waitlist them together.
    const seatingGroupPartyKey = new Map<string, string>();
    for (const group of seatingGroups) {
      if (group.splitPolicy !== "DO_NOT_SPLIT") continue;
      const acceptedUserIds = new Set(
        group.members
          .filter((m) => m.status === "ACCEPTED")
          .map((m) => m.userId),
      );
      for (const [userId, participantId] of participantByUser) {
        if (acceptedUserIds.has(userId)) {
          seatingGroupPartyKey.set(participantId, group.id);
        }
      }
    }

    // Campaign continuity: participants whose RSVP references a campaign get
    // soft preference for the table(s) running that same campaign this session.
    const campaignTableIds = new Map<string, string[]>();
    for (const table of tables) {
      if (table.campaignId) {
        const ids = campaignTableIds.get(table.campaignId) ?? [];
        ids.push(table.id);
        campaignTableIds.set(table.campaignId, ids);
      }
    }

    const engineParticipants = participants
      .filter((p) => p.assignmentEligible)
      // Backup DMs who have been pulled to DM role are excluded from player seating.
      .filter((p) => p.backupDmStatus !== "BACKUP_PULLED_TO_DM")
      .map((p) => {
        const campaignPreferences = p.rsvp?.campaignId
          ? (campaignTableIds.get(p.rsvp.campaignId) ?? [])
          : [];
        const existing = preferTableMap.get(p.id) ?? [];
        return {
          id: p.id,
          displayName: p.displayName,
          // Seating group overrides take precedence over default partyKey.
          partyKey: seatingGroupPartyKey.get(p.id) ?? p.partyKey,
          category: p.playerCategory,
          lockedTableId:
            p.assignments.find(
              (a) => a.locked && a.status === "ASSIGNED",
            )?.eventTableId ?? null,
          avoidParticipantIds: avoidParticipantMap.get(p.id),
          avoidTableIds: avoidTableMap.get(p.id),
          preferredTableIds: [...new Set([...campaignPreferences, ...existing])],
        };
      });

    const engineTables = tables.map((t) => ({
      id: t.id,
      title: t.title,
      tableType: t.tableType,
      softCap: t.softCap,
      hardCap: t.hardCap,
      locked: t.locked || t.status === "LOCKED",
      hasDm: Boolean(t.ambassadorProfileId),
      existingParticipantIds: t.assignments
        .filter((a) => a.locked && a.status === "ASSIGNED")
        .map((a) => a.eventParticipantId),
    }));

    return assignParticipantsToTables(engineParticipants, engineTables);
  }

  // Write assignment results to the database inside a transaction.
  // statusMap converts engine "ASSIGNED"/"WAITLISTED" to the DB enum value.
  private async persistAssignments(
    tx: Parameters<Parameters<PrismaService["client"]["$transaction"]>[0]>[0],
    eventId: string,
    actorDiscordId: string,
    guildId: string,
    result: AssignmentResult,
    assignedStatus: "PROJECTED_SEATED" | "CONFIRMED_SEATED",
    waitlistedStatus: "PROJECTED_WAITLISTED" | "CONFIRMED_WAITLISTED",
    auditAction: string,
    extraAuditData: Record<string, unknown> = {},
  ) {
    // Remove existing non-locked projected/pending assignments.
    await tx.assignment.updateMany({
      where: {
        eventId,
        locked: false,
        status: {
          in: [
            "ASSIGNED",
            "WAITLISTED",
            "UNASSIGNED",
            "PROJECTED_SEATED",
            "PROJECTED_WAITLISTED",
          ],
        },
      },
      data: {
        status: "REMOVED",
        reason: "Removed by assignment recalculation",
      },
    });

    for (const decision of result.decisions) {
      await tx.assignment.create({
        data: {
          eventId,
          eventParticipantId: decision.participantId,
          eventTableId: decision.tableId,
          status:
            decision.status === "ASSIGNED" ? assignedStatus : waitlistedStatus,
          reasonCode: decision.reasonCode,
          reason: decision.reason,
          assignedBy: actorDiscordId,
          // Confirmed assignments are locked so they survive future recalculation.
          locked: assignedStatus === "CONFIRMED_SEATED",
        },
      });
    }

    await tx.auditLog.create({
      data: {
        guildId,
        eventId,
        actorDiscordId,
        action: auditAction,
        reasonCode: auditAction,
        afterValue: {
          decidedCount: result.decisions.length,
          warningCount: result.warnings.length,
          assignedStatus,
          waitlistedStatus,
          ...extraAuditData,
        },
      },
    });
  }

  async runAssignments(eventId: string, actorDiscordId: string) {
    await this.requireSeating(eventId);
    const eventData = await this.loadEventForAssignment(eventId);
    const isLocked = Boolean(eventData.assignmentLockedAt);

    const assignedStatus = isLocked
      ? ("CONFIRMED_SEATED" as const)
      : ("PROJECTED_SEATED" as const);
    const waitlistedStatus = isLocked
      ? ("CONFIRMED_WAITLISTED" as const)
      : ("PROJECTED_WAITLISTED" as const);

    try {
      const result = this.computeAssignments(eventData);

      await this.prisma.client.$transaction(async (tx) => {
        await this.persistAssignments(
          tx, eventId, actorDiscordId, eventData.guildId,
          result, assignedStatus, waitlistedStatus,
          "assignment.recalculated",
          { isLocked },
        );
      });

      return result;
    } catch (error) {
      this.metrics.assignmentFailures.inc();
      await this.alerts.sendOpsAlert("Assignment run failed", {
        eventId,
        actorDiscordId,
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  // Lock assignments: recompute from current RSVPs/tables/groups/preferences,
  // then atomically write as CONFIRMED and set assignmentLockedAt.
  // This prevents confirming stale projected state.
  async lockAssignments(eventId: string, raw: unknown) {
    const input = lockAssignmentsInputSchema.parse(raw);
    await this.requireSeating(eventId);

    const eventData = await this.loadEventForAssignment(eventId);
    if (eventData.assignmentLockedAt) {
      throw new BadRequestException(
        "Assignments are already locked for this event",
      );
    }

    try {
      // Fresh compute — any RSVP changes since last runAssignments are included.
      const result = this.computeAssignments(eventData);
      const lockedAt = new Date();

      await this.prisma.client.$transaction(async (tx) => {
        await this.persistAssignments(
          tx, eventId, input.actorDiscordId, eventData.guildId,
          result,
          "CONFIRMED_SEATED",
          "CONFIRMED_WAITLISTED",
          "assignment.locked",
          { lockedAt: lockedAt.toISOString(), reason: input.reason ?? "Manual lock" },
        );

        // Set the lock timestamp.
        await tx.event.update({
          where: { id: eventId },
          data: { assignmentLockedAt: lockedAt },
        });

        // F02: enqueue per-recipient assignment notices in the same transaction
        // as the committed lock, so a crash after commit cannot lose them and
        // manual and scheduled locks share one path. One notice per Discord user
        // per lock revision (dedupe across participant representations).
        const participants = await tx.eventParticipant.findMany({
          where: {
            eventId,
            participantType: "PRIMARY",
            assignmentEligible: true,
            discordUserId: { not: null },
          },
          select: {
            discordUserId: true,
            assignments: {
              where: { status: { in: ["CONFIRMED_SEATED", "ASSIGNED"] } },
              select: { id: true },
            },
          },
        });
        const byUser = new Map<string, boolean>();
        for (const p of participants) {
          if (!p.discordUserId) continue;
          byUser.set(p.discordUserId, (byUser.get(p.discordUserId) ?? false) || p.assignments.length > 0);
        }
        if (byUser.size > 0) {
          await tx.eventMessageJob.createMany({
            data: [...byUser].map(([discordUserId, seated]) => ({
              deliveryKey: assignmentDeliveryKey(eventId, lockedAt, discordUserId),
              eventId,
              messageType: seated ? ("ASSIGNMENT_SEATED" as const) : ("ASSIGNMENT_WAITLISTED" as const),
              targetType: "USER" as const,
              targetId: discordUserId,
              scheduledFor: lockedAt,
              status: "PENDING" as const,
            })),
            skipDuplicates: true,
          });
        }
      });

      // Post table roster to event thread after lock (fire-and-forget).
      void this.postRosterToThread(eventId, result).catch((err) =>
        this.logger.warn({ err, eventId }, "Failed to post roster to event thread"),
      );

      return { ok: true, lockedAt, decisions: result.decisions.length, warnings: result.warnings };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      this.metrics.assignmentFailures.inc();
      await this.alerts.sendOpsAlert("Assignment lock failed", {
        eventId,
        actorDiscordId: input.actorDiscordId,
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  // ─── Thread roster post ───────────────────────────────────────────────────

  private async postRosterToThread(eventId: string, result: AssignmentResult): Promise<void> {
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      select: {
        title: true,
        gameSystem: true,
        eventType: true,
        discordThreadId: true,
        tables: { select: { id: true, title: true, ambassadorProfile: { select: { displayName: true } } } },
        participants: { select: { id: true, displayName: true } },
      },
    });
    if (!event?.discordThreadId) return;

    const participantById = new Map(event.participants.map((p) => [p.id, p]));
    const tableById = new Map(event.tables.map((t) => [t.id, t]));

    const seatedByTable = new Map<string, string[]>();
    const waitlisted: string[] = [];

    for (const decision of result.decisions) {
      const name = participantById.get(decision.participantId)?.displayName ?? decision.participantId;
      if (decision.status === "ASSIGNED" && decision.tableId) {
        const list = seatedByTable.get(decision.tableId) ?? [];
        list.push(name);
        seatedByTable.set(decision.tableId, list);
      } else {
        waitlisted.push(name);
      }
    }

    const w = eventWording(event.eventType, event.gameSystem);
    const lines: string[] = [`**Seating for ${event.title}**\n`];
    for (const [tableId, names] of seatedByTable) {
      const table = tableById.get(tableId);
      const dmLine = table?.ambassadorProfile?.displayName
        ? ` (${w.host}: ${table.ambassadorProfile.displayName})`
        : "";
      lines.push(`**${table?.title ?? tableId}**${dmLine}`);
      lines.push(names.map((n) => `— ${n}`).join("\n"));
      lines.push("");
    }
    if (waitlisted.length > 0) {
      lines.push(`**Waitlisted:** ${waitlisted.join(", ")}`);
    }

    await this.discordRole.postToThread(event.discordThreadId, lines.join("\n"));
  }

  // ─── Backup DM lifecycle ──────────────────────────────────────────────────

  // List backup DM candidates for an event, sorted by burnout-aware priority.
  // Priority: least recently DM'd, lowest recent DM count, earliest RSVP.
  async listBackupDmCandidates(eventId: string) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
    });
    if (!event) throw new NotFoundException("Event not found");

    const backupRsvps = await this.prisma.client.rSVP.findMany({
      where: { eventId, signupRole: "BACKUP_DM", status: "GOING" },
      include: {
        playerProfile: {
          include: {
            // Attach ambassador profile for burnout stats
          },
        },
        participants: {
          where: {
            backupDmStatus: {
              in: [
                "BACKUP_AVAILABLE_AS_PLAYER",
                "BACKUP_ON_STANDBY",
              ],
            },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    // Load ambassador profiles for burnout stats
    const ambassadorProfiles = await this.prisma.client.ambassadorProfile.findMany({
      where: {
        guildId: event.guildId,
        discordUserId: { in: backupRsvps.map((r) => r.primaryDiscordUserId) },
      },
    });
    const ambassadorByUser = new Map(
      ambassadorProfiles.map((a) => [a.discordUserId, a]),
    );

    const candidates = backupRsvps.map((rsvp) => {
      const ambassador = ambassadorByUser.get(rsvp.primaryDiscordUserId);
      return {
        rsvpId: rsvp.id,
        discordUserId: rsvp.primaryDiscordUserId,
        participantId: rsvp.participants[0]?.id ?? null,
        backupDmStatus: rsvp.participants[0]?.backupDmStatus ?? null,
        rsvpCreatedAt: rsvp.createdAt,
        lastDmDate: ambassador?.lastDmDate ?? null,
        dmCountLast30Days: ambassador?.dmCountLast30Days ?? 0,
        backupPullCountLast90Days: ambassador?.backupPullCountLast90Days ?? 0,
      };
    });

    // Burnout-aware priority sort:
    // 1. Available (not on standby) first
    // 2. Least recently DM'd (null = never, highest priority)
    // 3. Lowest dmCountLast30Days
    // 4. Lowest backupPullCountLast90Days
    // 5. Earlier RSVP timestamp
    candidates.sort((a, b) => {
      // Null lastDmDate = never DM'd → highest priority (smallest epoch)
      const aDate = a.lastDmDate?.getTime() ?? 0;
      const bDate = b.lastDmDate?.getTime() ?? 0;
      if (aDate !== bDate) return aDate - bDate;
      if (a.dmCountLast30Days !== b.dmCountLast30Days)
        return a.dmCountLast30Days - b.dmCountLast30Days;
      if (a.backupPullCountLast90Days !== b.backupPullCountLast90Days)
        return a.backupPullCountLast90Days - b.backupPullCountLast90Days;
      return a.rsvpCreatedAt.getTime() - b.rsvpCreatedAt.getTime();
    });

    return candidates;
  }

  async handleBackupDmAction(eventId: string, raw: unknown) {
    const input = backupDmPullInputSchema.parse(raw);
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
    });
    if (!event) throw new NotFoundException("Event not found");
    if (event.status === "CANCELLED") throw new ForbiddenException("This event has been cancelled.");

    const participant = await this.prisma.client.eventParticipant.findUnique({
      where: { id: input.participantId },
      include: {
        assignments: {
          where: {
            status: { in: ["PROJECTED_SEATED", "CONFIRMED_SEATED", "ASSIGNED"] },
            locked: false,
          },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });
    if (!participant || participant.eventId !== eventId) {
      throw new NotFoundException("Participant not found");
    }
    if (participant.signupRole !== "BACKUP_DM") {
      throw new BadRequestException("Participant is not a backup DM");
    }

    // Idempotency guard: if this participant is already in a terminal backup DM state,
    // return the current state without re-running the pull/decline logic.
    const terminalStatuses = ["BACKUP_PULLED_TO_DM", "BACKUP_DECLINED_PULL", "BACKUP_RELEASED_AS_PLAYER"];
    if (participant.backupDmStatus && terminalStatuses.includes(participant.backupDmStatus)) {
      return {
        ok: true,
        participantId: participant.id,
        backupDmStatus: participant.backupDmStatus,
        alreadySettled: true,
      };
    }

    return this.prisma.client.$transaction(async (tx) => {
      let newStatus: string;
      let auditAction: string;

      if (input.action === "pull") {
        // Multi-offer: check if another backup DM already covered the shortage.
        // If a BACKUP_PULLED_TO_DM participant already exists for this event,
        // auto-decline this accept so we don't pull more DMs than needed.
        const alreadyPulledCount = await tx.eventParticipant.count({
          where: {
            eventId,
            signupRole: "BACKUP_DM",
            backupDmStatus: "BACKUP_PULLED_TO_DM",
            id: { not: participant.id },
          },
        });
        // Count active (non-cancelled) DM tables to determine if the shortage is filled.
        const activeTableCount = await tx.eventTable.count({
          where: { eventId, status: { notIn: ["CANCELLED", "COMPLETED"] } },
        });
        // If there are already as many pulled DMs as there are DM tables (or more),
        // the shortage is covered — auto-decline rather than pull.
        if (alreadyPulledCount > 0 && alreadyPulledCount >= activeTableCount) {
          newStatus = "BACKUP_DECLINED_PULL";
          auditAction = "backup_dm.declined";
          await tx.eventParticipant.update({
            where: { id: participant.id },
            data: { backupDmStatus: "BACKUP_DECLINED_PULL" },
          });
          await tx.auditLog.create({
            data: {
              guildId: event.guildId,
              eventId,
              actorDiscordId: input.actorDiscordId,
              action: auditAction,
              reasonCode: "slot_filled",
              afterValue: { participantId: participant.id, backupDmStatus: newStatus, reason: "DM slot already filled by another backup" },
            },
          });
          return { ok: true, participantId: participant.id, backupDmStatus: newStatus, slotAlreadyFilled: true };
        }

        newStatus = "BACKUP_PULLED_TO_DM";
        auditAction = "backup_dm.pulled";

        // Remove the backup DM's player seat assignment (hard block).
        const playerAssignment = participant.assignments[0];
        if (playerAssignment) {
          await tx.assignment.update({
            where: { id: playerAssignment.id },
            data: {
              status: "REMOVED",
              reason: "Player seat released — backup DM pulled to DM role",
            },
          });
          await tx.auditLog.create({
            data: {
              guildId: event.guildId,
              eventId,
              actorDiscordId: input.actorDiscordId,
              action: "backup_dm.player_seat_released",
              reasonCode: "backup_dm_pulled",
              afterValue: {
                participantId: input.participantId,
                releasedAssignmentId: playerAssignment.id,
              },
            },
          });
        }

        // Update DM burnout stats on their ambassador profile.
        await tx.ambassadorProfile.updateMany({
          where: {
            guildId: event.guildId,
            discordUserId: participant.discordUserId ?? undefined,
          },
          data: {
            lastDmDate: new Date(),
            dmCountLast30Days: { increment: 1 },
            backupPullCountLast90Days: { increment: 1 },
          },
        });
      } else if (input.action === "release") {
        newStatus = "BACKUP_RELEASED_AS_PLAYER";
        auditAction = "backup_dm.released";
      } else {
        // decline: backup DM keeps their player seat
        newStatus = "BACKUP_DECLINED_PULL";
        auditAction = "backup_dm.declined";
      }

      await tx.eventParticipant.update({
        where: { id: input.participantId },
        data: {
          backupDmStatus: newStatus as Parameters<typeof tx.eventParticipant.update>[0]["data"]["backupDmStatus"],
        },
      });

      await tx.auditLog.create({
        data: {
          guildId: event.guildId,
          eventId,
          actorDiscordId: input.actorDiscordId,
          action: auditAction,
          reasonCode: input.action,
          afterValue: {
            participantId: input.participantId,
            backupDmStatus: newStatus,
            reason: input.reason,
          },
        },
      });

      return {
        ok: true,
        participantId: input.participantId,
        backupDmStatus: newStatus,
      };
    });
  }

  // ─── Seating groups ───────────────────────────────────────────────────────

  async createSeatingGroup(
    eventId: string,
    requestedByUserId: string,
    splitPolicy: "DO_NOT_SPLIT" | "SPLIT_IF_NEEDED" | "ORGANIZER_DECIDES" = "ORGANIZER_DECIDES",
  ) {
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
    });
    if (!event) throw new NotFoundException("Event not found");

    // Each user may only have one seating group per event.
    const existing = await this.prisma.client.eventSeatingGroup.findFirst({
      where: {
        eventId,
        members: { some: { userId: requestedByUserId, status: "ACCEPTED" } },
      },
    });
    if (existing) {
      throw new BadRequestException(
        "You are already in a seating group for this event",
      );
    }

    return this.prisma.client.eventSeatingGroup.create({
      data: {
        eventId,
        requestedByUserId,
        splitPolicy,
        members: {
          create: { userId: requestedByUserId, status: "ACCEPTED" },
        },
      },
      include: { members: true },
    });
  }

  async joinSeatingGroup(groupId: string, userId: string) {
    const group = await this.prisma.client.eventSeatingGroup.findUnique({
      where: { id: groupId },
      include: { members: true },
    });
    if (!group) throw new NotFoundException("Seating group not found");
    if (group.members.length >= group.maxSize) {
      throw new BadRequestException("Seating group is full");
    }

    return this.prisma.client.eventSeatingGroupMember.upsert({
      where: { groupId_userId: { groupId, userId } },
      create: { groupId, userId, status: "ACCEPTED" },
      update: { status: "ACCEPTED" },
    });
  }

  async leaveSeatingGroup(groupId: string, userId: string) {
    return this.prisma.client.eventSeatingGroupMember.updateMany({
      where: { groupId, userId },
      data: { status: "DECLINED" },
    });
  }

  async updateSeatingGroupPolicy(
    groupId: string,
    requestedByUserId: string,
    splitPolicy: "DO_NOT_SPLIT" | "SPLIT_IF_NEEDED" | "ORGANIZER_DECIDES",
  ) {
    const group = await this.prisma.client.eventSeatingGroup.findUnique({
      where: { id: groupId },
    });
    if (!group) throw new NotFoundException("Seating group not found");
    if (group.requestedByUserId !== requestedByUserId) {
      throw new ForbiddenException(
        "Only the group creator can update the split policy",
      );
    }

    return this.prisma.client.eventSeatingGroup.update({
      where: { id: groupId },
      data: { splitPolicy },
      include: { members: true },
    });
  }

  async getMySeatingGroup(eventId: string, userId: string) {
    return this.prisma.client.eventSeatingGroup.findFirst({
      where: {
        eventId,
        members: { some: { userId, status: "ACCEPTED" } },
      },
      include: { members: true },
    });
  }

  async listSeatingGroups(eventId: string) {
    return this.prisma.client.eventSeatingGroup.findMany({
      where: { eventId },
      include: { members: true },
      orderBy: { createdAt: "asc" },
    });
  }

  // ─── Signup preferences ───────────────────────────────────────────────────

  async upsertPreference(
    eventId: string,
    userId: string,
    raw: unknown,
  ) {
    const input = z.object({
      preferenceType: z.enum(["PREFER_DM", "AVOID_DM", "PREFER_PLAYER", "AVOID_PLAYER", "NOTE"]),
      targetUserId: z.string().min(1).optional(),
      note: z.string().trim().max(1000).optional(),
      strength: z.enum(["SOFT", "HARD"]).default("SOFT"),
    }).parse(raw);

    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
    });
    if (!event) throw new NotFoundException("Event not found");
    if (event.status === "CANCELLED") throw new ForbiddenException("This event has been cancelled.");

    // Find existing preference of this type for the same target.
    const existing = await this.prisma.client.eventSignupPreference.findFirst({
      where: {
        eventId,
        userId,
        preferenceType: input.preferenceType,
        targetUserId: input.targetUserId ?? null,
      },
    });

    if (existing) {
      return this.prisma.client.eventSignupPreference.update({
        where: { id: existing.id },
        data: { note: input.note, strength: input.strength },
      });
    }

    return this.prisma.client.eventSignupPreference.create({
      data: {
        eventId,
        userId,
        preferenceType: input.preferenceType,
        targetUserId: input.targetUserId,
        note: input.note,
        strength: input.strength,
      },
    });
  }

  async deletePreference(prefId: string, userId: string) {
    const pref = await this.prisma.client.eventSignupPreference.findUnique({
      where: { id: prefId },
    });
    if (!pref) throw new NotFoundException("Preference not found");
    if (pref.userId !== userId) {
      throw new ForbiddenException("Cannot delete another user's preference");
    }
    return this.prisma.client.eventSignupPreference.delete({
      where: { id: prefId },
    });
  }

  // Returns own preferences only — no privacy leakage.
  async listMyPreferences(eventId: string, userId: string) {
    return this.prisma.client.eventSignupPreference.findMany({
      where: { eventId, userId },
      orderBy: { createdAt: "asc" },
    });
  }

  // Admin-only: all preferences with private avoid data visible to organizers.
  async listAllPreferences(eventId: string) {
    return this.prisma.client.eventSignupPreference.findMany({
      where: { eventId },
      orderBy: { createdAt: "asc" },
    });
  }

  // ─── Attendance ───────────────────────────────────────────────────────────

  async confirmAttendance(eventId: string, raw: unknown) {
    const input = attendanceInputSchema.parse(raw);
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      include: { eventType: { select: { requiresAttendanceConfirmation: true } } },
    });
    if (!event) throw new NotFoundException("Event not found");
    if (!event.eventType.requiresAttendanceConfirmation) {
      throw new ForbiddenException("Attendance tracking is off for this event.");
    }

    return this.prisma.client.$transaction(async (tx) => {
      for (const record of input.records) {
        await tx.attendanceRecord.upsert({
          where: {
            eventId_eventParticipantId: {
              eventId,
              eventParticipantId: record.eventParticipantId,
            },
          },
          create: {
            eventId,
            eventParticipantId: record.eventParticipantId,
            eventTableId: record.eventTableId,
            rsvpId: record.rsvpId,
            status: record.status,
            notes: record.notes,
            confirmedByDiscordId: input.actorDiscordId,
          },
          update: {
            eventTableId: record.eventTableId,
            status: record.status,
            notes: record.notes,
            confirmedByDiscordId: input.actorDiscordId,
            confirmedAt: new Date(),
          },
        });

        await tx.eventParticipant.update({
          where: { id: record.eventParticipantId },
          data: { confirmationStatus: record.status },
        });
      }

      await tx.auditLog.create({
        data: {
          guildId: event.guildId,
          eventId,
          actorDiscordId: input.actorDiscordId,
          action: "attendance.confirmed",
          afterValue: { count: input.records.length },
        },
      });

      return { ok: true, count: input.records.length };
    });
  }

  // ─── Metrics ──────────────────────────────────────────────────────────────

  async refreshDbConnectionMetric() {
    const rows = await this.prisma.client.$queryRaw<
      Array<{ count: bigint | number }>
    >`
      SELECT count(*)::int AS count
      FROM pg_stat_activity
      WHERE datname = current_database()
    `;
    const count = Number(rows[0]?.count ?? 0);
    const limit = Number.parseInt(
      process.env.DATABASE_PLAN_MAX_CONNECTIONS ?? "25",
      10,
    );
    const threshold = Number.parseFloat(
      process.env.DATABASE_CONNECTION_ALERT_THRESHOLD ?? "0.7",
    );

    this.metrics.dbConnections.set(count);
    this.metrics.dbConnectionLimit.set(limit);

    if (count >= limit * threshold) {
      await this.alerts.sendOpsAlert(
        "Database connection usage exceeded threshold",
        { count, limit, threshold },
      );
    }
  }

}


function checkRegistrationWindow(event: {
  signupOpensAt: Date | null;
  signupClosesAt: Date | null;
}) {
  const now = new Date();
  if (event.signupOpensAt && now < event.signupOpensAt) {
    throw new ForbiddenException("Registration for this event has not opened yet.");
  }
  if (event.signupClosesAt && now > event.signupClosesAt) {
    throw new ForbiddenException("Registration for this event has closed.");
  }
}

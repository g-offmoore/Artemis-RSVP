import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import {
  eventSeriesCreateSchema,
  eventTypeUpdateSchema,
  seriesGenerateSchema,
  WEEKDAY_TO_JS,
  makeDateInTimezone,
  nextWeekdayDateInTimezone,
  parseRecurrenceRule,
  cursorAfterOccurrenceKey,
  occurrenceKeyFor,
  parseOccurrenceKey,
  eventKindPreset,
  legacySpec,
  nextSlots,
  recurrenceSpecSchema,
  describeRecurrence,
  type RecurrenceSpec,
} from "@artemis/domain";
import { z } from "zod";
import { DiscordEventPostService } from "./discord-event-post.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { EventsService } from "./events.service.js";
import { createEventType, resolveOwnedEventType } from "./event-type.util.js";

@Injectable()
export class EventSeriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly posts?: DiscordEventPostService,
  ) {}

  async create(body: unknown) {
    const input = eventSeriesCreateSchema.parse(body);

    // EventType + EventSeries are created together so a failure partway through
    // never leaves an orphaned EventType row with no owning series.
    return this.prisma.client.$transaction(async (tx) => {
      const defaultGameSystem = input.defaultGameSystem ?? eventKindPreset(input.eventType.kind).defaultGameSystem;
      const eventType = await createEventType(tx, input.guildId, input.eventType, defaultGameSystem);
      return tx.eventSeries.create({
        data: {
          guildId: input.guildId,
          eventTypeId: eventType.id,
          name: input.name,
          defaultChannelId: input.defaultChannelId,
          recurrenceRule: input.recurrenceSpec ? "SPEC" : input.recurrenceRule!,
          ...(input.recurrenceSpec ? { recurrenceSpec: input.recurrenceSpec } : {}),
          signupOpenHoursBefore: input.signupOpenHoursBefore,
          signupCloseHoursBefore: input.signupCloseHoursBefore,
          defaultRoleCleanupDays: input.defaultRoleCleanupDays,
          defaultTitle: input.defaultTitle ?? input.name,
          defaultGameSystem,
          defaultCapacity: input.defaultCapacity ?? null,
          defaultDescription: input.defaultDescription,
          defaultImageUrl: input.defaultImageUrl,
          defaultStartHour: input.defaultStartHour,
          defaultStartMinute: input.defaultStartMinute,
          defaultDurationMinutes: input.defaultDurationMinutes,
          shortageAlertHoursBefore: input.shortageAlertHoursBefore ?? null,
          ...(input.attendeeReminderOffsetsMinutes
            ? { attendeeReminderOffsetsMinutes: input.attendeeReminderOffsetsMinutes }
            : {}),
          attendeeReminderText: input.attendeeReminderText ?? null,
          createdByDiscordId: input.createdByDiscordId,
        },
      });
    });
  }

  /**
   * Edit this series' own template signup-option config (affects only
   * occurrences generated after this edit — already-generated occurrences own
   * independent EventType copies). Copy-on-write: if this row predates
   * per-series overrides and is still shared with other events/series, it's
   * cloned first so this edit can never mutate a sibling.
   */
  async updateEventType(id: string, raw: unknown) {
    const input = eventTypeUpdateSchema.parse(raw);
    return this.prisma.client.$transaction(async (tx) => {
      const series = await tx.eventSeries.findUnique({ where: { id }, select: { eventTypeId: true } });
      if (!series) throw new NotFoundException("Series not found");
      const owned = await resolveOwnedEventType(tx, series.eventTypeId, { kind: "series", id });
      return tx.eventType.update({ where: { id: owned.id }, data: input });
    });
  }

  async list(guildId: string) {
    return this.prisma.client.eventSeries.findMany({
      where: { guildId },
      include: { _count: { select: { events: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  async get(seriesId: string) {
    const series = await this.prisma.client.eventSeries.findUnique({
      where: { id: seriesId },
      include: {
        eventType: true,
        events: {
          orderBy: { startAt: "asc" },
          where: { startAt: { gte: new Date() }, status: { not: "CANCELLED" } },
          select: { id: true, title: true, startAt: true, endAt: true, status: true, messageId: true },
        },
        _count: { select: { events: true } },
      },
    });
    if (!series) throw new NotFoundException("Series not found");
    return series;
  }


  /**
   * Generate the next N occurrence slots after the latest existing slot in the
   * series. Past events are never touched. Only WEEKLY (optionally biweekly)
   * recurrence is supported in v1. Occurrence times are constructed in the guild
   * timezone so they are DST-safe across spring/fall transitions.
   *
   * Concurrency (F03): every occurrence has a stable slot key that is unique per
   * series, so simultaneous calls cannot create the same slot twice; a caller
   * that loses the race reports the winner's event as part of its batch. A
   * cancelled or moved occurrence keeps its key, so its slot is never
   * regenerated. Passing `requestId` makes a retried request return the
   * original batch.
   */
  async generate(seriesId: string, body: unknown): Promise<GenerateResult> {
    const { count, requestId } = seriesGenerateSchema.parse(body ?? {});

    const exists = await this.prisma.client.eventSeries.findUnique({
      where: { id: seriesId },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException("Series not found");

    if (!requestId) return this.generateBatch(seriesId, count);

    try {
      await this.prisma.client.seriesGenerationRequest.create({
        data: { seriesId, requestId, count },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const prior = await this.prisma.client.seriesGenerationRequest.findUnique({
        where: { seriesId_requestId: { seriesId, requestId } },
      });
      if (prior?.result) return prior.result as unknown as GenerateResult;
      throw new ConflictException("This generation request is still in progress");
    }

    let result: GenerateResult;
    try {
      result = await this.generateBatch(seriesId, count);
    } catch (err) {
      // Release the key so the caller can retry a request that failed.
      await this.prisma.client.seriesGenerationRequest
        .delete({ where: { seriesId_requestId: { seriesId, requestId } } })
        .catch(() => undefined);
      throw err;
    }
    await this.prisma.client.seriesGenerationRequest.update({
      where: { seriesId_requestId: { seriesId, requestId } },
      data: { result: JSON.parse(JSON.stringify(result)) },
    });
    return result;
  }

  private async generateBatch(seriesId: string, count: number): Promise<GenerateResult> {
    const series = await this.prisma.client.eventSeries.findUnique({
      where: { id: seriesId },
      include: { eventType: true },
    });
    if (!series) throw new NotFoundException("Series not found");

    // Resolve the guild timezone once for the whole batch.
    const settings = await this.prisma.client.guildSettings.findUnique({
      where: { guildId: series.guildId },
      select: { defaultTimezone: true },
    });
    const guildTz = settings?.defaultTimezone ?? "America/New_York";

    // Continue after the latest slot ever generated, including cancelled
    // tombstones and occurrences that were moved to another day. With no slots
    // yet, start after today.
    const latest = await this.prisma.client.event.findFirst({
      where: { seriesId: series.id, occurrenceKey: { not: null } },
      orderBy: { occurrenceKey: "desc" },
      select: { occurrenceKey: true },
    });
    const spec = await this.specFor(series, guildTz, latest?.occurrenceKey ?? null);
    const tz = spec.timezone;
    const afterKey = latest?.occurrenceKey ?? occurrenceKeyFor(new Date(), tz);
    const slots = nextSlots(spec, afterKey, count);

    // Each occurrence gets its own independent EventType row, cloned from the
    // series' current signup-option values, so editing one occurrence later
    // never affects siblings or the series template.
    const eventTypeOverrides = {
      name: series.eventType.name,
      kind: series.eventType.kind,
      attendeeLabel: series.eventType.attendeeLabel,
      hostLabel: series.eventType.hostLabel,
      groupLabel: series.eventType.groupLabel,
      requiresRsvp: series.eventType.requiresRsvp,
      allowsGuests: series.eventType.allowsGuests,
      maxGuestsPerRsvp: series.eventType.maxGuestsPerRsvp,
      requiresAmbassadors: series.eventType.requiresAmbassadors,
      requiresTableAssignment: series.eventType.requiresTableAssignment,
      usesPlayerCategories: series.eventType.usesPlayerCategories,
      createsTemporaryRoles: series.eventType.createsTemporaryRoles,
      requiresAttendanceConfirmation: series.eventType.requiresAttendanceConfirmation,
      sendsFeedbackPrompts: series.eventType.sendsFeedbackPrompts,
      usesWaitlist: series.eventType.usesWaitlist,
      allowsNameOnlyWalkIns: series.eventType.allowsNameOnlyWalkIns,
    };

    const events: GenerateResult["events"] = [];
    let created = 0;
    for (const slot of slots) {
      const occurrenceKey = slot.key;
      const { year, month, day } = parseOccurrenceKey(occurrenceKey);
      const startAt = makeDateInTimezone(year, month, day, series.defaultStartHour, series.defaultStartMinute, tz);
      const endAt = new Date(startAt.getTime() + series.defaultDurationMinutes * 60 * 1000);

      // A slot that already exists was created by a concurrent request; report
      // it as part of this batch rather than also creating the following slot.
      const existing = await this.findSlot(series.id, occurrenceKey);
      if (existing) {
        events.push({ ...existing, occurrenceKey, existing: true });
        continue;
      }

      const signupOpensAt = series.signupOpenHoursBefore
        ? new Date(startAt.getTime() - series.signupOpenHoursBefore * 60 * 60 * 1000)
        : undefined;
      const signupClosesAt = new Date(startAt.getTime() - series.signupCloseHoursBefore * 60 * 60 * 1000);

      try {
        const event = await this.events.create(
          {
            guildId: series.guildId,
            channelId: series.defaultChannelId,
            // Q02: alternating programs set their own title and game.
            title: slot.program?.title ?? (series.defaultTitle || series.name),
            description: series.defaultDescription ?? undefined,
            imageUrl: series.defaultImageUrl ?? undefined,
            eventType: eventTypeOverrides,
            gameSystem: slot.program?.gameSystem ?? series.defaultGameSystem,
            capacity: series.defaultCapacity,
            startAt: startAt.toISOString(),
            endAt: endAt.toISOString(),
            signupOpensAt: signupOpensAt?.toISOString(),
            signupClosesAt: signupClosesAt.toISOString(),
            shortageAlertHoursBefore: series.shortageAlertHoursBefore ?? undefined,
            // P02: snapshot the series reminder policy; later edits to the
            // occurrence do not change the series and vice versa.
            attendeeReminderOffsetsMinutes: series.attendeeReminderOffsetsMinutes,
            attendeeReminderText: series.attendeeReminderText,
            createdByDiscordId: series.createdByDiscordId,
            seriesId: series.id,
          },
          { occurrenceKey, seriesRevision: series.recurrenceRevision },
        );
        events.push({ id: event.id, startAt: event.startAt, occurrenceKey, existing: false });
        created++;
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // Lost the race for this slot between the check and the insert.
        const winner = await this.findSlot(series.id, occurrenceKey);
        if (!winner) throw err;
        events.push({ ...winner, occurrenceKey, existing: true });
      }
    }

    return { created, events, ended: slots.length < count };
  }

  /** Q02: preview a spec before saving it. */
  previewSpec(raw: unknown) {
    const input = previewSchema.parse(raw);
    return {
      summary: describeRecurrence(input.recurrenceSpec),
      slots: nextSlots(input.recurrenceSpec, occurrenceKeyFor(new Date(), input.recurrenceSpec.timezone), input.count),
    };
  }

  /** Q02: what Generate would create next for this series. Changes nothing. */
  async upcomingSlots(seriesId: string, count = 8) {
    const series = await this.prisma.client.eventSeries.findUnique({ where: { id: seriesId } });
    if (!series) throw new NotFoundException("Series not found");
    const settings = await this.prisma.client.guildSettings.findUnique({
      where: { guildId: series.guildId },
      select: { defaultTimezone: true },
    });
    const latest = await this.prisma.client.event.findFirst({
      where: { seriesId, occurrenceKey: { not: null } },
      orderBy: { occurrenceKey: "desc" },
      select: { occurrenceKey: true },
    });
    const spec = await this.specFor(series, settings?.defaultTimezone ?? "America/New_York", latest?.occurrenceKey ?? null, {
      dryRun: true,
    });
    const after = latest?.occurrenceKey ?? occurrenceKeyFor(new Date(), spec.timezone);
    return {
      summary: describeRecurrence(spec),
      spec,
      revision: series.recurrenceRevision,
      slots: nextSlots(spec, after, Math.min(Math.max(count, 1), 24)),
    };
  }

  /**
   * Q02: edit the schedule and template.
   * - TEMPLATE_ONLY: only occurrences generated from now on use the change.
   * - THIS_AND_FOLLOWING: also update occurrences already generated from
   *   `fromEventId` on that have not started, are not cancelled, and that
   *   staff have not edited on their own (detached ones keep their details).
   * A new schedule pattern never moves or removes occurrences that already
   * exist; it decides the slots generated after them.
   */
  async updateSchedule(seriesId: string, raw: unknown, now = new Date()) {
    const input = scheduleUpdateSchema.parse(raw);
    const series = await this.prisma.client.eventSeries.findUnique({ where: { id: seriesId } });
    if (!series) throw new NotFoundException("Series not found");

    let from: { startAt: Date } | null = null;
    if (input.scope === "THIS_AND_FOLLOWING") {
      from = await this.prisma.client.event.findFirst({
        where: { id: input.fromEventId, seriesId },
        select: { startAt: true },
      });
      if (!from) throw new NotFoundException("That occurrence is not part of this series");
    }

    const template = {
      ...(input.defaultTitle !== undefined ? { defaultTitle: input.defaultTitle } : {}),
      ...(input.defaultDescription !== undefined ? { defaultDescription: input.defaultDescription } : {}),
      ...(input.defaultGameSystem !== undefined ? { defaultGameSystem: input.defaultGameSystem } : {}),
      ...(input.defaultCapacity !== undefined ? { defaultCapacity: input.defaultCapacity } : {}),
      ...(input.defaultStartHour !== undefined ? { defaultStartHour: input.defaultStartHour } : {}),
      ...(input.defaultStartMinute !== undefined ? { defaultStartMinute: input.defaultStartMinute } : {}),
      ...(input.defaultDurationMinutes !== undefined ? { defaultDurationMinutes: input.defaultDurationMinutes } : {}),
    };
    const updated = await this.prisma.client.eventSeries.update({
      where: { id: seriesId },
      data: {
        ...template,
        ...(input.recurrenceSpec ? { recurrenceSpec: input.recurrenceSpec, recurrenceRule: "SPEC" } : {}),
        recurrenceRevision: { increment: 1 },
      },
    });
    await this.prisma.client.auditLog.create({
      data: {
        guildId: series.guildId,
        actorDiscordId: input.actorDiscordId,
        action: "series.schedule_updated",
        afterValue: JSON.parse(
          JSON.stringify({ scope: input.scope, fromEventId: input.fromEventId ?? null, ...template, recurrenceSpec: input.recurrenceSpec ?? null }),
        ),
      },
    });

    let applied = 0;
    let skippedDetached = 0;
    if (from) {
      const where = {
        seriesId,
        startAt: { gte: from.startAt, gt: now },
        status: { notIn: ["CANCELLED" as const, "COMPLETED" as const, "IN_PROGRESS" as const] },
      };
      skippedDetached = await this.prisma.client.event.count({ where: { ...where, seriesDetached: true } });
      const targets = await this.prisma.client.event.findMany({
        where: { ...where, seriesDetached: false },
        orderBy: { startAt: "asc" },
        take: MAX_FOLLOWING,
        select: { id: true, startAt: true, occurrenceKey: true, messageId: true },
      });
      const timeChanged =
        input.defaultStartHour !== undefined || input.defaultStartMinute !== undefined || input.defaultDurationMinutes !== undefined;
      const settings = timeChanged
        ? await this.prisma.client.guildSettings.findUnique({ where: { guildId: series.guildId }, select: { defaultTimezone: true } })
        : null;
      const tz = (input.recurrenceSpec ?? (series.recurrenceSpec as { timezone?: string } | null))?.timezone ??
        settings?.defaultTimezone ??
        "America/New_York";

      for (const target of targets) {
        const body: Record<string, unknown> = { actorDiscordId: input.actorDiscordId };
        if (input.defaultTitle !== undefined) body.title = input.defaultTitle;
        if (input.defaultDescription !== undefined) body.description = input.defaultDescription;
        if (input.defaultGameSystem !== undefined) body.gameSystem = input.defaultGameSystem;
        if (input.defaultCapacity !== undefined) body.capacity = input.defaultCapacity;
        if (timeChanged) {
          const { year, month, day } = parseOccurrenceKey(target.occurrenceKey ?? occurrenceKeyFor(target.startAt, tz));
          const startAt = makeDateInTimezone(year, month, day, updated.defaultStartHour, updated.defaultStartMinute, tz);
          body.startAt = startAt.toISOString();
          body.endAt = new Date(startAt.getTime() + updated.defaultDurationMinutes * 60_000).toISOString();
        }
        await this.events.update(target.id, body, { fromSeries: true, seriesRevision: updated.recurrenceRevision });
        if (target.messageId && this.posts) {
          await this.posts.publishEventPost(target.id, input.actorDiscordId).catch(() => undefined);
        }
        applied++;
      }
    }

    return { revision: updated.recurrenceRevision, applied, skippedDetached };
  }

  /**
   * Q02: the series' recurrence as a spec. Legacy WEEKLY rules go through the
   * adapter; biweekly parity still comes from the persisted anchor, set once
   * with a conditional write so concurrent first generations agree.
   */
  private async specFor(
    series: {
      id: string;
      recurrenceRule: string;
      recurrenceSpec: unknown;
      recurrenceAnchorAt: Date | null;
      defaultStartHour: number;
      defaultStartMinute: number;
    },
    guildTz: string,
    latestKey: string | null,
    options: { dryRun?: boolean } = {},
  ): Promise<RecurrenceSpec> {
    if (series.recurrenceSpec) {
      const parsed = recurrenceSpecSchema.safeParse(series.recurrenceSpec);
      if (!parsed.success) throw new BadRequestException("This series has an invalid schedule. Edit the schedule to fix it.");
      return parsed.data;
    }
    let intervalWeeks: 1 | 2;
    let weekday: string;
    try {
      ({ weekday, intervalWeeks } = parseRecurrenceRule(series.recurrenceRule));
    } catch {
      throw new BadRequestException(`Invalid recurrence rule: ${series.recurrenceRule}`);
    }
    if (intervalWeeks === 1) {
      return legacySpec(series.recurrenceRule, latestKey ?? occurrenceKeyFor(new Date(), guildTz), guildTz);
    }
    let anchor = series.recurrenceAnchorAt;
    if (!anchor) {
      const cursor = latestKey ? cursorAfterOccurrenceKey(latestKey, guildTz) : new Date();
      const first = nextWeekdayDateInTimezone(cursor, WEEKDAY_TO_JS[weekday], guildTz);
      const { year, month, day } = parseOccurrenceKey(occurrenceKeyFor(first, guildTz));
      const candidate = makeDateInTimezone(year, month, day, series.defaultStartHour, series.defaultStartMinute, guildTz);
      if (options.dryRun) return legacySpec(series.recurrenceRule, occurrenceKeyFor(candidate, guildTz), guildTz);
      await this.prisma.client.eventSeries.updateMany({
        where: { id: series.id, recurrenceAnchorAt: null },
        data: { recurrenceAnchorAt: candidate },
      });
      const reread = await this.prisma.client.eventSeries.findUnique({
        where: { id: series.id },
        select: { recurrenceAnchorAt: true },
      });
      anchor = reread?.recurrenceAnchorAt ?? candidate;
    }
    return legacySpec(series.recurrenceRule, occurrenceKeyFor(anchor, guildTz), guildTz);
  }

  private findSlot(seriesId: string, occurrenceKey: string) {
    return this.prisma.client.event.findUnique({
      where: { seriesId_occurrenceKey: { seriesId, occurrenceKey } },
      select: { id: true, startAt: true },
    });
  }
}

const MAX_FOLLOWING = 60;

const previewSchema = z.object({
  guildId: z.string().min(1),
  recurrenceSpec: recurrenceSpecSchema,
  count: z.coerce.number().int().min(1).max(24).default(10),
});

const scheduleUpdateSchema = z
  .object({
    actorDiscordId: z.string().regex(/^\d{5,25}$/),
    scope: z.enum(["TEMPLATE_ONLY", "THIS_AND_FOLLOWING"]),
    fromEventId: z.string().min(1).optional(),
    recurrenceSpec: recurrenceSpecSchema.optional(),
    defaultTitle: z.string().trim().min(1).max(120).optional(),
    defaultDescription: z.string().trim().max(2000).nullable().optional(),
    defaultGameSystem: z.string().trim().min(1).max(80).optional(),
    defaultCapacity: z.number().int().min(1).max(10000).nullable().optional(),
    defaultStartHour: z.number().int().min(0).max(23).optional(),
    defaultStartMinute: z.number().int().min(0).max(59).optional(),
    defaultDurationMinutes: z.number().int().min(30).max(720).optional(),
  })
  .refine((v) => v.scope !== "THIS_AND_FOLLOWING" || Boolean(v.fromEventId), {
    message: "Pick the occurrence the change starts from.",
  });

export type GenerateResult = {
  created: number;
  /** Q02: the schedule has no more slots (until/count reached). */
  ended?: boolean;
  events: Array<{ id: string; startAt: Date; occurrenceKey: string; existing: boolean }>;
};

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

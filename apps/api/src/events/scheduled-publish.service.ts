import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { computeDeliveryBackoffMs, sanitizeDeliveryError } from "@artemis/domain";
import { z } from "zod";
import { MetricsService } from "../metrics/metrics.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { DiscordEventPostService } from "./discord-event-post.service.js";
import { EventsService } from "./events.service.js";

// Q08: publish a draft at a set time. The draft stays private (no post, jobs,
// role, thread or signups) until then. When due, the worker:
//   1. re-checks the event is still waiting (not cancelled, not already
//      posted, start still ahead),
//   2. moves DRAFT -> SCHEDULED once (publishDraft is a conditional update,
//      so a retry never sets things up twice),
//   3. posts under the existing publish lease (a retry edits the same post
//      instead of making a second one),
//   4. clears the schedule. Failures push publishAt later with backoff and
//      stop after MAX_ATTEMPTS with the error kept for staff.

const MAX_ATTEMPTS = 5;
const PER_TICK = 10;

const scheduleSchema = z.object({
  publishAt: z.coerce.date(),
  actorDiscordId: z.string().regex(/^\d{5,25}$/),
});

export type ScheduledPublishOutcome = "PUBLISHED" | "RETRY" | "GAVE_UP" | "DROPPED";

@Injectable()
export class ScheduledPublishService {
  private readonly logger = new Logger(ScheduledPublishService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly events: EventsService,
    private readonly posts: DiscordEventPostService,
  ) {}

  async schedule(eventId: string, raw: unknown, now = new Date()) {
    const input = scheduleSchema.parse(raw);
    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      select: { id: true, guildId: true, status: true, startAt: true },
    });
    if (!event) throw new NotFoundException("Event not found");
    if (event.status !== "DRAFT") throw new ConflictException("Only a draft can be scheduled. This event is already live.");
    if (input.publishAt.getTime() < now.getTime() - 60_000) throw new BadRequestException("Pick a time in the future.");
    if (input.publishAt >= event.startAt) throw new BadRequestException("Publish before the event starts.");

    // Conditional: a draft published meanwhile is not rescheduled.
    const updated = await this.prisma.client.event.updateMany({
      where: { id: eventId, status: "DRAFT" },
      data: {
        publishAt: input.publishAt,
        publishScheduledBy: input.actorDiscordId,
        publishAttempts: 0,
        publishLastError: null,
      },
    });
    if (updated.count === 0) throw new ConflictException("Only a draft can be scheduled. This event is already live.");
    await this.prisma.client.auditLog.create({
      data: {
        guildId: event.guildId,
        eventId,
        actorDiscordId: input.actorDiscordId,
        action: "event.publish_scheduled",
        afterValue: { publishAt: input.publishAt.toISOString() },
      },
    });
    return { publishAt: input.publishAt };
  }

  async unschedule(eventId: string, actorDiscordId: string) {
    const event = await this.prisma.client.event.findUnique({ where: { id: eventId }, select: { guildId: true } });
    if (!event) throw new NotFoundException("Event not found");
    await this.prisma.client.event.updateMany({
      where: { id: eventId, status: "DRAFT" },
      data: { publishAt: null, publishScheduledBy: null, publishAttempts: 0, publishLastError: null },
    });
    await this.prisma.client.auditLog.create({
      data: { guildId: event.guildId, eventId, actorDiscordId, action: "event.publish_unscheduled" },
    });
    return { publishAt: null };
  }

  /** Worker: publish drafts whose time has come. */
  async tick(now = new Date()): Promise<{ published: number; failed: number }> {
    if (!process.env.DISCORD_TOKEN) return { published: 0, failed: 0 };
    const due = await this.prisma.client.event.findMany({
      where: { publishAt: { lte: now }, status: { in: ["DRAFT", "SCHEDULED"] } },
      orderBy: { publishAt: "asc" },
      take: PER_TICK,
      select: { id: true },
    });
    let published = 0;
    let failed = 0;
    for (const { id } of due) {
      const outcome = await this.publishDue(id, now);
      if (outcome === "PUBLISHED") published++;
      else if (outcome === "RETRY" || outcome === "GAVE_UP") failed++;
    }
    return { published, failed };
  }

  async publishDue(id: string, now = new Date()): Promise<ScheduledPublishOutcome> {
    const event = await this.prisma.client.event.findUnique({
      where: { id },
      select: {
        id: true,
        guildId: true,
        status: true,
        messageId: true,
        startAt: true,
        publishAt: true,
        publishAttempts: true,
        publishScheduledBy: true,
      },
    });
    if (!event?.publishAt || event.publishAt > now) return "DROPPED";

    // Re-check before acting: cancelled or already-posted events, and events
    // that already started, are never published by the schedule.
    const stale =
      (event.status !== "DRAFT" && event.status !== "SCHEDULED") ||
      (event.status === "SCHEDULED" && event.messageId) ||
      event.startAt <= now;
    if (stale) {
      await this.prisma.client.event.update({
        where: { id },
        data: {
          publishAt: null,
          publishLastError: event.startAt <= now && !event.messageId ? "Not published: the event had already started." : null,
        },
      });
      return "DROPPED";
    }

    const actor = event.publishScheduledBy ?? "system";
    try {
      await this.events.publishDraft(id, actor);
      await this.posts.publishEventPost(id, actor);
      await this.prisma.client.event.update({
        where: { id },
        data: { publishAt: null, publishAttempts: 0, publishLastError: null },
      });
      await this.prisma.client.auditLog.create({
        data: { guildId: event.guildId, eventId: id, actorDiscordId: actor, action: "event.published_on_schedule" },
      });
      return "PUBLISHED";
    } catch (err) {
      this.metrics.discordFailures.inc({ operation: "scheduled_publish" });
      const attempts = event.publishAttempts + 1;
      const lastError = sanitizeDeliveryError(err instanceof Error ? err.message : String(err));
      const giveUp = attempts >= MAX_ATTEMPTS;
      await this.prisma.client.event.update({
        where: { id },
        data: {
          publishAttempts: attempts,
          publishLastError: giveUp ? `Gave up after ${attempts} tries: ${lastError}` : lastError,
          publishAt: giveUp ? null : new Date(now.getTime() + computeDeliveryBackoffMs(attempts)),
        },
      });
      this.logger.warn(`Scheduled publish failed for ${id} (try ${attempts}): ${lastError}`);
      return giveUp ? "GAVE_UP" : "RETRY";
    }
  }
}

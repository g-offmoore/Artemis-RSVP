import { createHash, randomBytes } from "node:crypto";
import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { z } from "zod";
import { buildIcsCalendar, CALENDAR_FEED_WINDOW } from "@artemis/domain";
import { PrismaService } from "../prisma/prisma.service.js";
import { personalFeedEntry, publicFeedEntry, type FeedEventRow } from "./feed-entries.js";

// P04 calendar feeds. A feed URL carries a random capability token; only its
// SHA-256 hash is stored, so the database never holds a working link. The
// plain link is shown once, when it is made. Revoking a feed or making a new
// personal link stops the old URL working.

const TOKEN_FILE = /^([A-Za-z0-9_-]{43})\.ics$/;
const LAST_ACCESS_GRANULARITY_MS = 60 * 60_000;
const MAX_FEED_EVENTS = 500;
const RELEASED_SEAT_STATUSES = ["CONFIRMED_SEATED", "ASSIGNED", "CONFIRMED_WAITLISTED", "WAITLISTED"] as const;

const eventSelect = {
  id: true,
  guildId: true,
  channelId: true,
  messageId: true,
  title: true,
  description: true,
  gameSystem: true,
  status: true,
  startAt: true,
  endAt: true,
  calendarSequence: true,
  createdAt: true,
  updatedAt: true,
} as const;

const createFeedSchema = z.object({
  guildId: z.string().min(1),
  scope: z.enum(["GUILD", "SERIES"]),
  seriesId: z.string().min(1).optional(),
  label: z.string().trim().max(80).optional(),
  createdByDiscordId: z.string().regex(/^\d{5,25}$/),
});

export function hashFeedToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function newFeedToken() {
  // 32 random bytes = 43 base64url characters.
  return randomBytes(32).toString("base64url");
}

@Injectable()
export class CalendarFeedsService {
  private readonly logger = new Logger(CalendarFeedsService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ─── Staff: server and series feeds ────────────────────────────────────

  async listFeeds(guildId: string) {
    const feeds = await this.prisma.client.calendarFeed.findMany({
      where: { guildId, scope: { in: ["GUILD", "SERIES"] }, revokedAt: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        scope: true,
        seriesId: true,
        label: true,
        createdByDiscordId: true,
        createdAt: true,
        lastAccessedAt: true,
      },
    });
    const seriesIds = feeds.map((f) => f.seriesId).filter((id): id is string => Boolean(id));
    const series = seriesIds.length
      ? await this.prisma.client.eventSeries.findMany({
          where: { id: { in: seriesIds }, guildId },
          select: { id: true, name: true },
        })
      : [];
    const names = new Map(series.map((s) => [s.id, s.name]));
    const personalCount = await this.prisma.client.calendarFeed.count({
      where: { guildId, scope: "PERSONAL", revokedAt: null },
    });
    return {
      feeds: feeds.map((f) => ({ ...f, seriesName: f.seriesId ? (names.get(f.seriesId) ?? null) : null })),
      personalCount,
    };
  }

  async createFeed(raw: unknown, headerGuildId: string | undefined) {
    const input = createFeedSchema.parse(raw);
    if (headerGuildId && input.guildId !== headerGuildId) {
      throw new ForbiddenException("guildId does not match this server");
    }
    let seriesId: string | null = null;
    if (input.scope === "SERIES") {
      if (!input.seriesId) throw new NotFoundException("Series not found");
      const series = await this.prisma.client.eventSeries.findFirst({
        where: { id: input.seriesId, guildId: input.guildId },
        select: { id: true },
      });
      if (!series) throw new NotFoundException("Series not found");
      seriesId = series.id;
    }
    const token = newFeedToken();
    const feed = await this.prisma.client.calendarFeed.create({
      data: {
        guildId: input.guildId,
        scope: input.scope,
        seriesId,
        label: input.label || null,
        tokenHash: hashFeedToken(token),
        createdByDiscordId: input.createdByDiscordId,
      },
      select: { id: true, scope: true, seriesId: true, label: true, createdAt: true },
    });
    return { feed, ...this.links(token) };
  }

  async revokeFeed(id: string, guildId: string) {
    const result = await this.prisma.client.calendarFeed.updateMany({
      where: { id, guildId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count === 0) throw new NotFoundException("Calendar feed not found");
    return { revoked: true };
  }

  // Staff kill switch: turns off every personal link on the server.
  async revokeAllPersonal(guildId: string) {
    const result = await this.prisma.client.calendarFeed.updateMany({
      where: { guildId, scope: "PERSONAL", revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { revoked: result.count };
  }

  // ─── Members: personal feed ────────────────────────────────────────────

  async personalStatus(guildId: string, discordUserId: string) {
    const feed = await this.prisma.client.calendarFeed.findFirst({
      where: { guildId, scope: "PERSONAL", discordUserId, revokedAt: null },
      select: { createdAt: true, lastAccessedAt: true },
    });
    return { active: Boolean(feed), createdAt: feed?.createdAt ?? null, lastAccessedAt: feed?.lastAccessedAt ?? null };
  }

  // Makes a new personal link and turns off any older one; a member who
  // shared or lost their link uses this to replace it.
  async createPersonal(guildId: string, discordUserId: string) {
    const token = newFeedToken();
    await this.prisma.client.$transaction([
      this.prisma.client.calendarFeed.updateMany({
        where: { guildId, scope: "PERSONAL", discordUserId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.client.calendarFeed.create({
        data: {
          guildId,
          scope: "PERSONAL",
          discordUserId,
          tokenHash: hashFeedToken(token),
          createdByDiscordId: discordUserId,
        },
      }),
    ]);
    return this.links(token);
  }

  async revokePersonal(guildId: string, discordUserId: string) {
    const result = await this.prisma.client.calendarFeed.updateMany({
      where: { guildId, scope: "PERSONAL", discordUserId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { revoked: result.count > 0 };
  }

  // ─── Public: the .ics file ─────────────────────────────────────────────

  async renderFeed(file: string): Promise<string> {
    const match = TOKEN_FILE.exec(file);
    // Unknown, malformed and revoked links all look the same to the caller.
    if (!match) throw new NotFoundException("Calendar not found");
    const feed = await this.prisma.client.calendarFeed.findUnique({
      where: { tokenHash: hashFeedToken(match[1]) },
    });
    if (!feed || feed.revokedAt) throw new NotFoundException("Calendar not found");

    this.touch(feed.id, feed.lastAccessedAt);

    const guild = await this.prisma.client.guildSettings.findUnique({
      where: { guildId: feed.guildId },
      select: { name: true },
    });
    const guildName = guild?.name ?? "Artemis";
    const now = Date.now();
    const window = {
      gte: new Date(now - CALENDAR_FEED_WINDOW.pastDays * 24 * 60 * 60_000),
      lte: new Date(now + CALENDAR_FEED_WINDOW.futureDays * 24 * 60 * 60_000),
    };
    // Only events with a public post; drafts and unposted events stay out.
    const published = { guildId: feed.guildId, messageId: { not: null }, status: { not: "DRAFT" as const }, startAt: window };

    if (feed.scope === "PERSONAL" && feed.discordUserId) {
      return this.renderPersonal(feed.discordUserId, published, guildName);
    }

    let name = guildName;
    const where: Record<string, unknown> = { ...published };
    if (feed.scope === "SERIES") {
      if (!feed.seriesId) throw new NotFoundException("Calendar not found");
      const series = await this.prisma.client.eventSeries.findFirst({
        where: { id: feed.seriesId, guildId: feed.guildId },
        select: { name: true },
      });
      if (!series) throw new NotFoundException("Calendar not found");
      where.seriesId = feed.seriesId;
      name = `${series.name} · ${guildName}`;
    }
    const events = await this.prisma.client.event.findMany({
      where,
      select: eventSelect,
      orderBy: { startAt: "asc" },
      take: MAX_FEED_EVENTS,
    });
    return buildIcsCalendar({ name: feed.label || name, events: events.map((e) => publicFeedEntry(e as FeedEventRow)) });
  }

  private async renderPersonal(discordUserId: string, published: Record<string, unknown>, guildName: string) {
    const events = await this.prisma.client.event.findMany({
      where: {
        ...published,
        OR: [
          { rsvps: { some: { primaryDiscordUserId: discordUserId } } },
          { tables: { some: { ambassadorProfile: { discordUserId } } } },
        ],
      },
      select: {
        ...eventSelect,
        assignmentLockedAt: true,
        // Only this person's own rows are read.
        rsvps: {
          where: { primaryDiscordUserId: discordUserId },
          select: {
            status: true,
            signupVersion: true,
            updatedAt: true,
            participants: { where: { participantType: "PRIMARY" }, select: { id: true } },
          },
        },
        tables: {
          where: { status: { not: "CANCELLED" }, ambassadorProfile: { discordUserId } },
          select: { title: true },
          take: 1,
        },
      },
      orderBy: { startAt: "asc" },
      take: MAX_FEED_EVENTS,
    });

    // Seats only for events whose seating has been released.
    const primaryIds = events
      .filter((e) => e.assignmentLockedAt)
      .flatMap((e) => e.rsvps.flatMap((r) => r.participants.map((p) => p.id)));
    const seats = primaryIds.length
      ? await this.prisma.client.assignment.findMany({
          where: { eventParticipantId: { in: primaryIds }, status: { in: [...RELEASED_SEAT_STATUSES] } },
          orderBy: { updatedAt: "desc" },
          select: { eventId: true, status: true, updatedAt: true, eventTable: { select: { title: true } } },
        })
      : [];
    const seatByEvent = new Map<string, (typeof seats)[number]>();
    for (const seat of seats) if (!seatByEvent.has(seat.eventId)) seatByEvent.set(seat.eventId, seat);

    const entries = events.map((e) => {
      const rsvp = e.rsvps[0] ?? null;
      const seat = seatByEvent.get(e.id);
      return personalFeedEntry({
        event: e as FeedEventRow & { assignmentLockedAt: Date | null },
        rsvp: rsvp ? { status: rsvp.status, signupVersion: rsvp.signupVersion, updatedAt: rsvp.updatedAt } : null,
        hostedTableTitle: e.tables[0]?.title ?? null,
        releasedSeat: seat
          ? { status: seat.status, tableTitle: seat.eventTable?.title ?? null, updatedAt: seat.updatedAt }
          : null,
      });
    });
    return buildIcsCalendar({ name: `My events · ${guildName}`, events: entries });
  }

  private touch(id: string, lastAccessedAt: Date | null) {
    if (lastAccessedAt && Date.now() - lastAccessedAt.getTime() < LAST_ACCESS_GRANULARITY_MS) return;
    this.prisma.client.calendarFeed
      .update({ where: { id }, data: { lastAccessedAt: new Date() } })
      .catch((error: unknown) => this.logger.warn(`Could not record feed access: ${String(error)}`));
  }

  private links(token: string) {
    const base = publicBaseUrl();
    const url = `${base}/api/v1/calendar/${token}.ics`;
    return { url, webcalUrl: url.replace(/^https?:\/\//, "webcal://") };
  }
}

function publicBaseUrl() {
  const configured = process.env.PUBLIC_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  if (process.env.NODE_ENV === "production") {
    throw new ServiceUnavailableException("Calendar links are not configured (PUBLIC_BASE_URL)");
  }
  return "http://localhost:3000";
}

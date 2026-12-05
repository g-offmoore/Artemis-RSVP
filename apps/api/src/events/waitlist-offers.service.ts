import { ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import {
  eventWording,
  offerExpiry,
  planOffers,
  sanitizeDeliveryError,
  seatProblem,
  tooCloseToStart,
  waitlistOfferCustomId,
  type AvoidPairs,
  type OfferTable,
  type WaitingParty,
} from "@artemis/domain";
import { z } from "zod";
import { MetricsService } from "../metrics/metrics.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { discord } from "./discord-rest.js";
import { lockEventForCapacity } from "./event-capacity.js";
import type { PrismaTx } from "./event-type.util.js";

// Q03: offer seats that open after seating is locked to the people still
// waiting, one party at a time, with a claim window. Rules live in
// @artemis/domain waitlist-offers.ts. Everything that decides who holds a
// seat runs under the event row lock (the same lock capacity signups use).

const SEATED = ["CONFIRMED_SEATED", "ASSIGNED"] as const;
const WAITING = ["CONFIRMED_WAITLISTED", "WAITLISTED"] as const;
const MAX_NOTIFY_ATTEMPTS = 5;
const EVENTS_PER_TICK = 25;
const HORIZON_MS = 14 * 86_400_000;

const actorSchema = z.object({ discordUserId: z.string().regex(/^\d{5,25}$/) });

export type ClaimOutcome =
  | { status: "CLAIMED"; tableTitle: string; eventTitle: string }
  | { status: "ALREADY_CLAIMED"; tableTitle: string }
  | { status: "EXPIRED" }
  | { status: "GONE"; reason: string };

type State = {
  event: { id: string; guildId: string; title: string; status: string; startAt: Date; assignmentLockedAt: Date | null; usesWaitlist: boolean };
  tables: OfferTable[];
  parties: Array<WaitingParty & { participantIds: string[] }>;
  avoids: AvoidPairs;
  offers: Array<{ id: string; rsvpId: string; eventTableId: string; status: string; partySize: number; createdAt: Date }>;
};

@Injectable()
export class WaitlistOffersService {
  private readonly logger = new Logger(WaitlistOffersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  /** Worker: expire old offers, refill seats, send offer DMs. */
  async tick(now = new Date()): Promise<{ offered: number; expired: number; invalidated: number; notified: number }> {
    const expiredRows = await this.prisma.client.waitlistOffer.findMany({
      where: { status: "PENDING", expiresAt: { lte: now } },
      select: { eventId: true },
    });
    const expired = expiredRows.length
      ? (
          await this.prisma.client.waitlistOffer.updateMany({
            where: { status: "PENDING", expiresAt: { lte: now } },
            data: { status: "EXPIRED", resolvedAt: now, reason: "Not claimed in time." },
          })
        ).count
      : 0;

    const events = await this.prisma.client.event.findMany({
      where: {
        assignmentLockedAt: { not: null },
        status: { notIn: ["DRAFT", "CANCELLED", "COMPLETED"] },
        startAt: { gt: now, lt: new Date(now.getTime() + HORIZON_MS) },
        eventType: { requiresTableAssignment: true, usesWaitlist: true },
      },
      orderBy: { startAt: "asc" },
      take: EVENTS_PER_TICK,
      select: { id: true },
    });
    const ids = new Set([...events.map((e) => e.id), ...expiredRows.map((r) => r.eventId)]);

    let offered = 0;
    let invalidated = 0;
    for (const id of ids) {
      const r = await this.refill(id, now);
      offered += r.offered;
      invalidated += r.invalidated;
    }
    const notified = await this.notifyPending(now);
    return { offered, expired, invalidated, notified };
  }

  /** Re-check pending offers for one event and offer any free seats. */
  async refill(eventId: string, now = new Date()): Promise<{ offered: number; invalidated: number }> {
    return this.prisma.client.$transaction(async (tx) => {
      await lockEventForCapacity(tx, eventId);
      const state = await loadState(tx, eventId);
      if (!state) return { offered: 0, invalidated: 0 };
      const { event } = state;

      const eventOver = !["SCHEDULED", "SIGNUP_OPEN", "SIGNUP_CLOSED", "LOCKED"].includes(event.status) || event.startAt <= now;
      const pending = state.offers.filter((o) => o.status === "PENDING").sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

      // Keep earlier offers first: each valid one holds its seats before the
      // next is checked, so a later offer never pushes out an earlier one.
      let invalidated = 0;
      for (const offer of pending) {
        const table = state.tables.find((t) => t.id === offer.eventTableId);
        const party = state.parties.find((p) => p.rsvpId === offer.rsvpId);
        const problem = eventOver
          ? "The event has started or was cancelled."
          : !event.assignmentLockedAt
            ? "Seating was unlocked."
            : !table
              ? "The group was removed."
              : !party
                ? "You're no longer on the waitlist."
                : seatProblem(party, table, state.avoids);
        if (problem) {
          await tx.waitlistOffer.update({
            where: { id: offer.id },
            data: { status: "INVALIDATED", resolvedAt: now, reason: problem },
          });
          invalidated++;
          continue;
        }
        table!.reserved += party!.size;
        if (party!.size !== offer.partySize) {
          await tx.waitlistOffer.update({ where: { id: offer.id }, data: { partySize: party!.size } });
        }
      }

      if (eventOver || !event.assignmentLockedAt || !event.usesWaitlist || tooCloseToStart(now, event.startAt)) {
        return { offered: 0, invalidated };
      }

      // Not offered again: anyone holding an offer, or who declined or let one
      // expire for this event.
      const passed = new Set(
        state.offers.filter((o) => o.status === "PENDING" || o.status === "DECLINED" || o.status === "EXPIRED").map((o) => o.rsvpId),
      );
      const plan = planOffers(
        state.tables,
        state.parties.filter((p) => !passed.has(p.rsvpId)),
        state.avoids,
      );
      const expiresAt = offerExpiry(now, event.startAt);
      for (const p of plan) {
        const party = state.parties.find((x) => x.rsvpId === p.rsvpId)!;
        const created = await tx.waitlistOffer.create({
          data: {
            guildId: event.guildId,
            eventId,
            eventTableId: p.tableId,
            rsvpId: p.rsvpId,
            discordUserId: party.userId,
            partySize: p.size,
            expiresAt,
          },
        });
        await tx.auditLog.create({
          data: {
            guildId: event.guildId,
            eventId,
            actorDiscordId: "system",
            action: "waitlist_offer.created",
            afterValue: { offerId: created.id, discordUserId: party.userId, tableId: p.tableId, partySize: p.size, expiresAt },
          },
        });
      }
      return { offered: plan.length, invalidated };
    });
  }

  /** The offered person takes the seat. Conditional: one claim per seat. */
  async eventIdFor(offerId: string): Promise<string | null> {
    const offer = await this.prisma.client.waitlistOffer.findUnique({ where: { id: offerId }, select: { eventId: true } });
    return offer?.eventId ?? null;
  }

  async claim(offerId: string, raw: unknown, now = new Date()): Promise<ClaimOutcome> {
    const { discordUserId } = actorSchema.parse(raw);
    const head = await this.prisma.client.waitlistOffer.findUnique({ where: { id: offerId }, select: { eventId: true } });
    if (!head) throw new NotFoundException("Offer not found");

    return this.prisma.client.$transaction(async (tx) => {
      await lockEventForCapacity(tx, head.eventId);
      const offer = await tx.waitlistOffer.findUniqueOrThrow({
        where: { id: offerId },
        include: { eventTable: { select: { title: true } } },
      });
      if (offer.discordUserId !== discordUserId) throw new ForbiddenException("This offer is for someone else.");
      if (offer.status === "CLAIMED") return { status: "ALREADY_CLAIMED" as const, tableTitle: offer.eventTable.title };
      if (offer.status === "EXPIRED" || (offer.status === "PENDING" && offer.expiresAt <= now)) {
        if (offer.status === "PENDING") {
          await tx.waitlistOffer.update({
            where: { id: offerId },
            data: { status: "EXPIRED", resolvedAt: now, reason: "Not claimed in time." },
          });
        }
        return { status: "EXPIRED" as const };
      }
      if (offer.status !== "PENDING") return { status: "GONE" as const, reason: offer.reason ?? "This offer is closed." };

      const state = await loadState(tx, offer.eventId);
      const table = state?.tables.find((t) => t.id === offer.eventTableId);
      const party = state?.parties.find((p) => p.rsvpId === offer.rsvpId);
      if (table && state) {
        // Seats held by other pending offers stay held; this offer's own hold
        // is what the claim uses.
        table.reserved = state.offers
          .filter((o) => o.status === "PENDING" && o.eventTableId === table.id && o.id !== offerId)
          .reduce((n, o) => n + o.partySize, 0);
      }
      const problem = !state
        ? "The event was removed."
        : state.event.startAt <= now || state.event.status === "CANCELLED"
          ? "The event has started or was cancelled."
          : !table
            ? "The group was removed."
            : !party
              ? "You're no longer on the waitlist."
              : seatProblem(party, table, state.avoids);
      if (problem) {
        await tx.waitlistOffer.update({
          where: { id: offerId },
          data: { status: "INVALIDATED", resolvedAt: now, reason: problem },
        });
        return { status: "GONE" as const, reason: problem };
      }

      // Seat the whole party. Nobody already seated is moved.
      await tx.assignment.updateMany({
        where: { eventParticipantId: { in: party!.participantIds }, status: { in: [...WAITING, "PROJECTED_WAITLISTED"] } },
        data: { status: "REMOVED", reason: "Took an offered seat" },
      });
      await tx.assignment.createMany({
        data: party!.participantIds.map((eventParticipantId) => ({
          eventId: offer.eventId,
          eventParticipantId,
          eventTableId: offer.eventTableId,
          status: "CONFIRMED_SEATED" as const,
          reasonCode: "WAITLIST_OFFER_CLAIMED",
          reason: "Claimed a seat offered from the waitlist",
          assignedBy: discordUserId,
          locked: true,
        })),
      });
      await tx.waitlistOffer.update({ where: { id: offerId }, data: { status: "CLAIMED", resolvedAt: now } });
      await tx.auditLog.create({
        data: {
          guildId: offer.guildId,
          eventId: offer.eventId,
          actorDiscordId: discordUserId,
          action: "waitlist_offer.claimed",
          afterValue: { offerId, tableId: offer.eventTableId, partySize: party!.size },
        },
      });
      return { status: "CLAIMED" as const, tableTitle: offer.eventTable.title, eventTitle: state!.event.title };
    });
  }

  /** The offered person says no; the seat goes to the next in line. */
  async decline(offerId: string, raw: unknown, now = new Date()) {
    const { discordUserId } = actorSchema.parse(raw);
    const offer = await this.prisma.client.waitlistOffer.findUnique({ where: { id: offerId } });
    if (!offer) throw new NotFoundException("Offer not found");
    if (offer.discordUserId !== discordUserId) throw new ForbiddenException("This offer is for someone else.");
    const done = await this.prisma.client.waitlistOffer.updateMany({
      where: { id: offerId, status: "PENDING" },
      data: { status: "DECLINED", resolvedAt: now, reason: "Declined." },
    });
    if (done.count > 0) {
      await this.prisma.client.auditLog.create({
        data: { guildId: offer.guildId, eventId: offer.eventId, actorDiscordId: discordUserId, action: "waitlist_offer.declined" },
      });
      await this.refill(offer.eventId, now);
    }
    return { declined: done.count > 0 };
  }

  /** Staff view of offers for one event. */
  list(eventId: string) {
    return this.prisma.client.waitlistOffer.findMany({
      where: { eventId },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { eventTable: { select: { title: true } } },
    });
  }

  // Offer DMs are sent whether or not optional attendee DMs are on, like
  // seating notices: they are about a seat the person asked for.
  private async notifyPending(now: Date): Promise<number> {
    const token = process.env.DISCORD_TOKEN;
    if (!token) return 0;
    const offers = await this.prisma.client.waitlistOffer.findMany({
      where: { status: "PENDING", notifiedAt: null, notifyAttempts: { lt: MAX_NOTIFY_ATTEMPTS }, expiresAt: { gt: now } },
      take: 20,
      include: {
        eventTable: { select: { title: true } },
        event: { select: { title: true, startAt: true, gameSystem: true, eventType: true } },
      },
    });
    let sent = 0;
    for (const offer of offers) {
      const w = eventWording(offer.event.eventType, offer.event.gameSystem);
      const ts = (d: Date, style: string) => `<t:${Math.floor(d.getTime() / 1000)}:${style}>`;
      const seats = offer.partySize === 1 ? "a seat" : `${offer.partySize} seats (your whole party)`;
      const content =
        `🎟️ **${offer.event.title}**: ${seats} opened up at **${offer.eventTable.title}**.\n` +
        `Starts ${ts(offer.event.startAt, "F")}.\n\n` +
        `Claim it by ${ts(offer.expiresAt, "t")} (${ts(offer.expiresAt, "R")}). After that it goes to the next person waiting. ` +
        `If you say no, or don't answer in time, you won't be offered another ${w.group} seat at this event.`;
      try {
        const dm = await discord(token, "/users/@me/channels", "POST", { recipient_id: offer.discordUserId });
        await discord(token, `/channels/${String(dm.id)}/messages`, "POST", {
          content,
          allowed_mentions: { parse: [] },
          components: [
            {
              type: 1,
              components: [
                { type: 2, style: 3, label: "Claim the seat", custom_id: waitlistOfferCustomId("claim", offer.id, offer.guildId) },
                { type: 2, style: 2, label: "No thanks", custom_id: waitlistOfferCustomId("decline", offer.id, offer.guildId) },
              ],
            },
          ],
        });
        await this.prisma.client.waitlistOffer.update({ where: { id: offer.id }, data: { notifiedAt: now, lastError: null } });
        sent++;
      } catch (err) {
        this.metrics.discordFailures.inc({ operation: "waitlist_offer_dm" });
        const lastError = sanitizeDeliveryError(err instanceof Error ? err.message : String(err));
        await this.prisma.client.waitlistOffer.update({
          where: { id: offer.id },
          data: { notifyAttempts: { increment: 1 }, lastError },
        });
        this.logger.warn(`Waitlist offer DM failed for ${offer.id}: ${lastError}`);
      }
    }
    return sent;
  }
}

/** Everything the offer rules need for one event, read inside the lock. */
async function loadState(tx: PrismaTx, eventId: string): Promise<State | null> {
  const event = await tx.event.findUnique({
    where: { id: eventId },
    select: {
      id: true,
      guildId: true,
      title: true,
      status: true,
      startAt: true,
      assignmentLockedAt: true,
      eventType: { select: { usesWaitlist: true } },
      tables: {
        select: {
          id: true,
          title: true,
          tableType: true,
          softCap: true,
          hardCap: true,
          status: true,
          locked: true,
          ambassadorProfile: { select: { discordUserId: true } },
          assignments: {
            where: { status: { in: [...SEATED] } },
            select: {
              eventParticipant: {
                select: { discordUserId: true, assignmentEligible: true, rsvpId: true, rsvp: { select: { status: true } } },
              },
            },
          },
        },
      },
      rsvps: {
        where: { status: "GOING", signupRole: { in: ["PLAYER", "BACKUP_DM"] } },
        select: {
          id: true,
          primaryDiscordUserId: true,
          selectedCategory: true,
          createdAt: true,
          participants: {
            where: { assignmentEligible: true },
            select: {
              id: true,
              participantType: true,
              discordUserId: true,
              assignments: { select: { status: true } },
            },
          },
        },
      },
      waitlistOffers: {
        select: { id: true, rsvpId: true, eventTableId: true, status: true, partySize: true, createdAt: true },
      },
    },
  });
  if (!event) return null;

  const tables: OfferTable[] = event.tables.map((t) => {
    const active = t.assignments
      .map((a) => a.eventParticipant)
      .filter((p) => p.assignmentEligible && (p.rsvpId === null || p.rsvp?.status === "GOING"));
    return {
      id: t.id,
      title: t.title,
      tableType: t.tableType,
      softCap: t.softCap,
      hardCap: t.hardCap,
      open: (t.status === "OPEN" || t.status === "FULL") && !t.locked && Boolean(t.ambassadorProfile),
      hostUserId: t.ambassadorProfile?.discordUserId ?? null,
      seatedUserIds: active.map((p) => p.discordUserId).filter((id): id is string => Boolean(id)),
      seated: active.length,
      reserved: 0,
    };
  });

  // Waiting: the primary's current seating is "waitlisted" and nobody in the
  // party has a seat.
  const parties = event.rsvps.flatMap((r) => {
    const primary = r.participants.find((p) => p.participantType === "PRIMARY");
    if (!primary) return [];
    const statuses = r.participants.flatMap((p) => p.assignments.map((a) => a.status as string));
    if (statuses.some((s) => (SEATED as readonly string[]).includes(s))) return [];
    if (!primary.assignments.some((a) => (WAITING as readonly string[]).includes(a.status))) return [];
    return [
      {
        rsvpId: r.id,
        userId: r.primaryDiscordUserId,
        memberUserIds: r.participants.map((p) => p.discordUserId).filter((id): id is string => Boolean(id)),
        size: r.participants.length,
        category: r.selectedCategory,
        createdAt: r.createdAt,
        participantIds: r.participants.map((p) => p.id),
      },
    ];
  });

  const prefs = await tx.eventSignupPreference.findMany({
    where: { eventId, preferenceType: { in: ["AVOID_PLAYER", "AVOID_DM"] }, targetUserId: { not: null } },
    select: { userId: true, targetUserId: true },
  });
  const avoids: AvoidPairs = new Set(prefs.map((p) => `${p.userId}>${p.targetUserId}`));

  return {
    event: {
      id: event.id,
      guildId: event.guildId,
      title: event.title,
      status: event.status,
      startAt: event.startAt,
      assignmentLockedAt: event.assignmentLockedAt,
      usesWaitlist: event.eventType.usesWaitlist,
    },
    tables,
    parties,
    avoids,
    offers: event.waitlistOffers,
  };
}

import { ConflictException } from "@nestjs/common";
import { rsvpConfirmationDeliveryKey } from "@artemis/domain";
import type { PrismaTx } from "./event-type.util.js";

// K01: events without table seating fill up to `Event.capacity`. A spot is
// one active person: a signed-up attendee, each of their guests, or a
// name-only walk-in. When the event is full new signups wait on the RSVP
// waitlist (RSVP.status WAITLISTED) if the waitlist is on, or are refused.
// Spots free up in signup order: the oldest waiting signup that fits goes
// first, and nobody behind it jumps the queue.

type CapacityEvent = {
  id: string;
  guildId: string;
  capacity: number | null;
  eventType: { requiresTableAssignment: boolean; usesWaitlist: boolean };
};

export function usesCapacity(event: CapacityEvent): event is CapacityEvent & { capacity: number } {
  return !event.eventType.requiresTableAssignment && typeof event.capacity === "number" && event.capacity > 0;
}

// Serializes capacity decisions for one event, so two people cannot both
// take the last spot.
export async function lockEventForCapacity(tx: PrismaTx, eventId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${eventId} FOR UPDATE`;
}

export async function takenSpots(tx: PrismaTx, eventId: string, exceptDiscordUserId?: string) {
  return tx.eventParticipant.count({
    where: {
      eventId,
      assignmentEligible: true,
      OR: [{ rsvpId: null }, { rsvp: { is: { status: "GOING" } } }],
      ...(exceptDiscordUserId ? { NOT: { rsvp: { is: { primaryDiscordUserId: exceptDiscordUserId } } } } : {}),
    },
  });
}

// The status a joining party gets, or a ConflictException when the event is
// full and has no waitlist.
export async function joinStatus(
  tx: PrismaTx,
  event: CapacityEvent & { capacity: number },
  discordUserId: string,
  partySize: number,
): Promise<"GOING" | "WAITLISTED"> {
  const taken = await takenSpots(tx, event.id, discordUserId);
  if (taken + partySize <= event.capacity) return "GOING";
  if (event.eventType.usesWaitlist) return "WAITLISTED";
  throw new ConflictException("This event is full.");
}

// Moves waiting signups into free spots, oldest first. Each promoted signup
// becomes a new signup version, so it gets a fresh confirmation DM when
// attendee DMs are on. Returns the promoted Discord user ids.
export async function promoteWaitlist(
  tx: PrismaTx,
  event: CapacityEvent & { capacity: number },
  options: { confirmations: boolean },
): Promise<string[]> {
  const waiting = await tx.rSVP.findMany({
    where: { eventId: event.id, status: "WAITLISTED" },
    orderBy: { createdAt: "asc" },
    include: { participants: { where: { assignmentEligible: true }, select: { id: true } } },
  });
  let free = event.capacity - (await takenSpots(tx, event.id));
  const promoted: string[] = [];
  for (const rsvp of waiting) {
    const party = Math.max(1, rsvp.participants.length);
    if (party > free) break;
    const updated = await tx.rSVP.update({
      where: { id: rsvp.id },
      data: { status: "GOING", signupVersion: { increment: 1 } },
    });
    free -= party;
    promoted.push(rsvp.primaryDiscordUserId);
    await tx.auditLog.create({
      data: {
        guildId: event.guildId,
        eventId: event.id,
        actorDiscordId: "system",
        action: "rsvp.promoted_from_waitlist",
        afterValue: { discordUserId: rsvp.primaryDiscordUserId },
      },
    });
    if (options.confirmations) {
      await tx.eventMessageJob.createMany({
        data: [
          {
            deliveryKey: rsvpConfirmationDeliveryKey(event.id, rsvp.primaryDiscordUserId, updated.signupVersion),
            eventId: event.id,
            messageType: "RSVP_CONFIRMATION",
            targetType: "USER",
            targetId: rsvp.primaryDiscordUserId,
            scheduledFor: new Date(),
          },
        ],
        skipDuplicates: true,
      });
    }
  }
  return promoted;
}

// Q03: after seating is locked, a seat that opens up (someone cancels, a
// group gets bigger) is offered to people still waiting, one party at a time,
// with a claim window. Pure planning rules, so they are tested without a DB.
//
// Policy (approved 2026-12-05):
// - Waiting order is kept: the oldest waiting signup that can take a seat
//   gets it. A party only skips ahead of an older one when the older one
//   cannot use any open seat (wrong track, not enough room for the whole
//   party, or an "avoid" with someone already seated).
// - An offer holds the seats for its whole party until it is claimed,
//   declined, expires (30 minutes, never past the start) or stops being
//   valid. Held seats count as taken, so two offers never share a seat.
// - Offers only fill a group up to its normal size (soft cap), never past
//   its hard cap, and never move anyone who already has a seat.
// - Someone who declines or lets an offer expire is not offered again for
//   that event; staff can still seat them by hand.

export const OFFER_WINDOW_MINUTES = 30;
/** No new offers this close to the start. */
export const OFFER_MIN_LEAD_MINUTES = 5;

export type OfferTable = {
  id: string;
  title: string;
  tableType: string;
  softCap: number;
  hardCap: number;
  /** Takes new players: not cancelled/completed, not locked, has a host. */
  open: boolean;
  hostUserId: string | null;
  seatedUserIds: string[];
  /** Seats taken by active seated players (guests count). */
  seated: number;
  /** Seats held by pending offers. */
  reserved: number;
};

export type WaitingParty = {
  rsvpId: string;
  userId: string;
  /** Discord ids in the party (primary first; guests with accounts). */
  memberUserIds: string[];
  size: number;
  category: string;
  createdAt: Date;
};

/** "a>b" means a asked not to sit with b (player or host). */
export type AvoidPairs = Set<string>;

export function freeSeats(table: OfferTable): number {
  if (!table.open) return 0;
  return Math.max(0, Math.min(table.softCap, table.hardCap) - table.seated - table.reserved);
}

export function avoidConflict(party: Pick<WaitingParty, "memberUserIds">, table: OfferTable, avoids: AvoidPairs): boolean {
  const others = table.hostUserId ? [...table.seatedUserIds, table.hostUserId] : table.seatedUserIds;
  return party.memberUserIds.some((m) => others.some((o) => avoids.has(`${m}>${o}`) || avoids.has(`${o}>${m}`)));
}

/** Why this party cannot take a seat at this table now, or null if it can. */
export function seatProblem(party: WaitingParty, table: OfferTable, avoids: AvoidPairs): string | null {
  if (!table.open) return "The group is no longer taking players.";
  if (party.category !== table.tableType) return "The group is on a different track.";
  if (party.size > freeSeats(table)) return "There isn't room for the whole party any more.";
  if (avoidConflict(party, table, avoids)) return "Someone at the group asked not to sit together.";
  return null;
}

export type PlannedOffer = { rsvpId: string; tableId: string; size: number };

/**
 * New offers to make. `parties` are people still waiting who have no pending
 * offer and were not passed over before. Tables already count held seats.
 */
export function planOffers(tables: OfferTable[], parties: WaitingParty[], avoids: AvoidPairs): PlannedOffer[] {
  const pool = tables.map((t) => ({ ...t }));
  const ordered = [...parties].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.rsvpId.localeCompare(b.rsvpId));
  const out: PlannedOffer[] = [];
  for (const party of ordered) {
    const fits = pool
      .filter((t) => seatProblem(party, t, avoids) === null)
      .sort((a, b) => freeSeats(b) - freeSeats(a) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
    const table = fits[0];
    if (!table) continue;
    table.reserved += party.size;
    out.push({ rsvpId: party.rsvpId, tableId: table.id, size: party.size });
  }
  return out;
}

/** When an offer made now stops being claimable. */
export function offerExpiry(now: Date, startAt: Date): Date {
  return new Date(Math.min(now.getTime() + OFFER_WINDOW_MINUTES * 60_000, startAt.getTime()));
}

export function tooCloseToStart(now: Date, startAt: Date): boolean {
  return startAt.getTime() - now.getTime() < OFFER_MIN_LEAD_MINUTES * 60_000;
}

// Button ids for the offer DM. guildId rides along because a DM has no guild.
export function waitlistOfferCustomId(action: "claim" | "decline", offerId: string, guildId: string): string {
  return `wloffer:${action}:${offerId}:${guildId}`;
}

export function parseWaitlistOfferCustomId(
  customId: string,
): { action: "claim" | "decline"; offerId: string; guildId: string } | null {
  const [prefix, action, offerId, guildId] = customId.split(":");
  if (prefix !== "wloffer" || (action !== "claim" && action !== "decline") || !offerId || !guildId) return null;
  return { action, offerId, guildId };
}

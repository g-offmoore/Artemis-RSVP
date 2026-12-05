import { describe, expect, it } from "vitest";
import {
  freeSeats,
  offerExpiry,
  parseWaitlistOfferCustomId,
  planOffers,
  seatProblem,
  waitlistOfferCustomId,
  type OfferTable,
  type WaitingParty,
} from "./waitlist-offers.js";

const table = (over: Partial<OfferTable> = {}): OfferTable => ({
  id: "t1",
  title: "Table A",
  tableType: "NORMAL",
  softCap: 5,
  hardCap: 6,
  open: true,
  hostUserId: "dm1",
  seatedUserIds: ["p1", "p2", "p3", "p4"],
  seated: 4,
  reserved: 0,
  ...over,
});
const party = (id: string, minutes: number, over: Partial<WaitingParty> = {}): WaitingParty => ({
  rsvpId: id,
  userId: `u-${id}`,
  memberUserIds: [`u-${id}`],
  size: 1,
  category: "NORMAL",
  createdAt: new Date(Date.UTC(2026, 11, 1, 12, minutes)),
  ...over,
});

describe("waitlist offers (Q03)", () => {
  it("fills to the soft cap and counts held seats", () => {
    expect(freeSeats(table())).toBe(1);
    expect(freeSeats(table({ reserved: 1 }))).toBe(0);
    expect(freeSeats(table({ softCap: 9, hardCap: 6 }))).toBe(2);
    expect(freeSeats(table({ open: false }))).toBe(0);
  });

  it("offers the seat to the oldest waiting party, once", () => {
    const plan = planOffers([table()], [party("b", 5), party("a", 1)], new Set());
    expect(plan).toEqual([{ rsvpId: "a", tableId: "t1", size: 1 }]);
  });

  it("holds every seat a party needs, so two offers never share a seat", () => {
    const plan = planOffers([table({ seated: 2, seatedUserIds: ["p1", "p2"] })], [party("a", 1, { size: 2 }), party("b", 2, { size: 2 })], new Set());
    expect(plan).toEqual([{ rsvpId: "a", tableId: "t1", size: 2 }]);
  });

  it("lets a later party take a seat the older one cannot use", () => {
    const plan = planOffers(
      [table()],
      [party("big", 1, { size: 2 }), party("heroic", 2, { category: "HEROIC" }), party("ok", 3)],
      new Set(),
    );
    expect(plan.map((p) => p.rsvpId)).toEqual(["ok"]);
  });

  it("respects avoid requests both ways, including the host", () => {
    expect(seatProblem(party("a", 1), table(), new Set(["u-a>p2"]))).toMatch(/not to sit/);
    expect(seatProblem(party("a", 1), table(), new Set(["p3>u-a"]))).toMatch(/not to sit/);
    expect(seatProblem(party("a", 1), table(), new Set(["u-a>dm1"]))).toMatch(/not to sit/);
    expect(seatProblem(party("a", 1), table(), new Set(["u-a>someone-else"]))).toBeNull();
  });

  it("never offers a group that lost its host or was locked", () => {
    expect(planOffers([table({ open: false })], [party("a", 1)], new Set())).toEqual([]);
  });

  it("spreads offers across groups, most room first", () => {
    const plan = planOffers(
      [table(), table({ id: "t2", title: "Table B", seated: 2, seatedUserIds: ["x", "y"] })],
      [party("a", 1), party("b", 2)],
      new Set(),
    );
    expect(plan).toEqual([
      { rsvpId: "a", tableId: "t2", size: 1 },
      { rsvpId: "b", tableId: "t2", size: 1 },
    ]);
  });

  it("gives 30 minutes, never past the start", () => {
    const now = new Date("2026-12-05T18:00:00Z");
    expect(offerExpiry(now, new Date("2026-12-05T23:00:00Z")).toISOString()).toBe("2026-12-05T18:30:00.000Z");
    expect(offerExpiry(now, new Date("2026-12-05T18:10:00Z")).toISOString()).toBe("2026-12-05T18:10:00.000Z");
  });

  it("round-trips the DM button id", () => {
    const id = waitlistOfferCustomId("claim", "off1", "123456789012345678");
    expect(id.length).toBeLessThanOrEqual(100);
    expect(parseWaitlistOfferCustomId(id)).toEqual({ action: "claim", offerId: "off1", guildId: "123456789012345678" });
    expect(parseWaitlistOfferCustomId("backupdm:accept:e:p")).toBeNull();
  });
});

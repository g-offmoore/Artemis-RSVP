import { afterEach, describe, expect, it, vi } from "vitest";
import { WaitlistOffersService } from "./waitlist-offers.service.js";

// Q03: offers are made in order, claimed once, and withdrawn when unsafe.

const now = new Date("2026-12-05T18:00:00Z");
const start = new Date("2026-12-05T23:00:00Z");

type Offer = {
  id: string;
  guildId: string;
  eventId: string;
  eventTableId: string;
  rsvpId: string;
  discordUserId: string;
  partySize: number;
  status: string;
  expiresAt: Date;
  reason: string | null;
  createdAt: Date;
  notifiedAt: Date | null;
};

function seated(userId: string) {
  return { eventParticipant: { discordUserId: userId, assignmentEligible: true, rsvpId: `r-${userId}`, rsvp: { status: "GOING" } } };
}
const uid = (id: string) => (id === "a" ? "111111" : "222222");

function waiting(id: string, minute: number, guests = 0) {
  return {
    id,
    primaryDiscordUserId: uid(id),
    selectedCategory: "NORMAL",
    createdAt: new Date(Date.UTC(2026, 11, 1, 12, minute)),
    participants: [
      { id: `p-${id}`, participantType: "PRIMARY", discordUserId: uid(id), assignments: [{ status: "CONFIRMED_WAITLISTED" }] },
      ...Array.from({ length: guests }, (_, i) => ({
        id: `p-${id}-g${i}`,
        participantType: "GUEST",
        discordUserId: null,
        assignments: [{ status: "CONFIRMED_WAITLISTED" }],
      })),
    ],
  };
}

function world(opts: { seatedUsers?: string[]; rsvps?: ReturnType<typeof waiting>[]; host?: boolean; offers?: Partial<Offer>[] } = {}) {
  const offers: Offer[] = (opts.offers ?? []).map((o, i) => ({
    id: `o${i + 1}`,
    guildId: "g1",
    eventId: "e1",
    eventTableId: "t1",
    rsvpId: "a",
    discordUserId: "111111",
    partySize: 1,
    status: "PENDING",
    expiresAt: new Date(now.getTime() + 20 * 60_000),
    reason: null,
    createdAt: new Date(now.getTime() - 60_000),
    notifiedAt: now,
    ...o,
  }));
  const table = {
    id: "t1",
    title: "Table A",
    tableType: "NORMAL",
    softCap: 5,
    hardCap: 6,
    status: "OPEN",
    locked: false,
    ambassadorProfile: opts.host === false ? null : { discordUserId: "dm1" },
    assignments: (opts.seatedUsers ?? ["p1", "p2", "p3", "p4"]).map(seated),
  };
  const event = {
    id: "e1",
    guildId: "g1",
    title: "Friday D&D",
    status: "SCHEDULED",
    startAt: start,
    assignmentLockedAt: new Date("2026-12-05T12:00:00Z"),
    eventType: { usesWaitlist: true },
    tables: [table],
    rsvps: opts.rsvps ?? [waiting("a", 1), waiting("b", 2)],
    waitlistOffers: offers,
  };
  const assignmentWrites: unknown[] = [];
  let seq = offers.length;
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    event: { findUnique: vi.fn().mockResolvedValue(event), findMany: vi.fn().mockResolvedValue([{ id: "e1" }]) },
    eventSignupPreference: { findMany: vi.fn().mockResolvedValue([]) },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    assignment: {
      updateMany: vi.fn().mockImplementation((a: unknown) => (assignmentWrites.push(["remove", a]), Promise.resolve({ count: 1 }))),
      createMany: vi.fn().mockImplementation((a: unknown) => (assignmentWrites.push(["seat", a]), Promise.resolve({ count: 1 }))),
    },
    waitlistOffer: {
      findUnique: vi.fn().mockImplementation((a: { where: { id: string } }) => Promise.resolve(offers.find((o) => o.id === a.where.id) ?? null)),
      findUniqueOrThrow: vi.fn().mockImplementation((a: { where: { id: string } }) =>
        Promise.resolve({ ...offers.find((o) => o.id === a.where.id)!, eventTable: { title: "Table A" } }),
      ),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockImplementation((a: { data: Partial<Offer> }) => {
        const o = { id: `o${++seq}`, status: "PENDING", reason: null, createdAt: now, notifiedAt: null, ...a.data } as Offer;
        offers.push(o);
        return Promise.resolve(o);
      }),
      update: vi.fn().mockImplementation((a: { where: { id: string }; data: Partial<Offer> }) => {
        Object.assign(offers.find((o) => o.id === a.where.id)!, a.data);
        return Promise.resolve({});
      }),
      updateMany: vi.fn().mockImplementation((a: { where: { id?: string; status?: string }; data: Partial<Offer> }) => {
        const hit = offers.filter((o) => (!a.where.id || o.id === a.where.id) && (!a.where.status || o.status === a.where.status));
        hit.forEach((o) => Object.assign(o, a.data));
        return Promise.resolve({ count: hit.length });
      }),
    },
  };
  const prisma = { client: { ...tx, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } };
  const svc = new WaitlistOffersService(prisma as never, { discordFailures: { inc: vi.fn() } } as never);
  return { svc, offers, event, table, assignmentWrites };
}

describe("waitlist seat offers (Q03)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("offers a freed seat to the oldest waiting signup with a 30-minute window", async () => {
    const { svc, offers } = world();
    await expect(svc.refill("e1", now)).resolves.toEqual({ offered: 1, invalidated: 0 });
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({ rsvpId: "a", eventTableId: "t1", partySize: 1 });
    expect(offers[0].expiresAt.toISOString()).toBe("2026-12-05T18:30:00.000Z");
    // Running again changes nothing: the seat is held.
    await expect(svc.refill("e1", now)).resolves.toEqual({ offered: 0, invalidated: 0 });
  });

  it("claims the seat for the whole party and moves nobody else", async () => {
    const { svc, offers, assignmentWrites } = world({ seatedUsers: ["p1", "p2", "p3"], rsvps: [waiting("a", 1, 1)] });
    await svc.refill("e1", now);
    expect(offers[0].partySize).toBe(2);
    const out = await svc.claim(offers[0].id, { discordUserId: "111111" }, now);
    expect(out).toMatchObject({ status: "CLAIMED", tableTitle: "Table A" });
    expect(offers[0].status).toBe("CLAIMED");
    const [, removed] = assignmentWrites[0] as [string, { where: { eventParticipantId: { in: string[] } } }];
    expect(removed.where.eventParticipantId.in).toEqual(["p-a", "p-a-g0"]);
    const [, seat] = assignmentWrites[1] as [string, { data: Array<{ status: string; eventTableId: string; locked: boolean }> }];
    expect(seat.data).toHaveLength(2);
    expect(seat.data.every((d) => d.status === "CONFIRMED_SEATED" && d.eventTableId === "t1" && d.locked)).toBe(true);
  });

  it("a second claim of the same offer does not seat twice", async () => {
    const { svc, offers, assignmentWrites } = world();
    await svc.refill("e1", now);
    await svc.claim(offers[0].id, { discordUserId: "111111" }, now);
    await expect(svc.claim(offers[0].id, { discordUserId: "111111" }, now)).resolves.toMatchObject({ status: "ALREADY_CLAIMED" });
    expect(assignmentWrites).toHaveLength(2);
  });

  it("an expired offer cannot be claimed", async () => {
    const { svc, offers, assignmentWrites } = world({ offers: [{ expiresAt: new Date(now.getTime() - 1000) }] });
    await expect(svc.claim(offers[0].id, { discordUserId: "111111" }, now)).resolves.toEqual({ status: "EXPIRED" });
    expect(offers[0].status).toBe("EXPIRED");
    expect(assignmentWrites).toHaveLength(0);
  });

  it("only the offered person can claim", async () => {
    const { svc, offers } = world({ offers: [{}] });
    await expect(svc.claim(offers[0].id, { discordUserId: "222222" }, now)).rejects.toThrow(/someone else/);
  });

  it("withdraws an offer when the host leaves, instead of seating anyone", async () => {
    const { svc, offers, assignmentWrites } = world({ host: false, offers: [{}] });
    await expect(svc.claim(offers[0].id, { discordUserId: "111111" }, now)).resolves.toMatchObject({ status: "GONE" });
    expect(offers[0].status).toBe("INVALIDATED");
    expect(assignmentWrites).toHaveLength(0);
  });

  it("withdraws an offer when staff filled the seat meanwhile (no hard-cap breach)", async () => {
    const { svc, offers } = world({ seatedUsers: ["p1", "p2", "p3", "p4", "p5"], offers: [{}] });
    await expect(svc.refill("e1", now)).resolves.toEqual({ offered: 0, invalidated: 1 });
    expect(offers[0].reason).toMatch(/room/);
  });

  it("a decline passes the seat to the next in line, and the decliner is not asked again", async () => {
    const { svc, offers } = world();
    await svc.refill("e1", now);
    await expect(svc.decline(offers[0].id, { discordUserId: "111111" }, now)).resolves.toEqual({ declined: true });
    expect(offers.map((o) => [o.rsvpId, o.status])).toEqual([
      ["a", "DECLINED"],
      ["b", "PENDING"],
    ]);
  });

  it("makes no offers once seating is unlocked, or close to the start", async () => {
    const a = world();
    a.event.assignmentLockedAt = null as never;
    await expect(a.svc.refill("e1", now)).resolves.toEqual({ offered: 0, invalidated: 0 });
    const b = world();
    b.event.startAt = new Date(now.getTime() + 2 * 60_000);
    await expect(b.svc.refill("e1", now)).resolves.toEqual({ offered: 0, invalidated: 0 });
  });
});

import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { CalendarFeedsService, hashFeedToken } from "./calendar-feeds.service.js";
import { CalendarFeedsController } from "./calendar-feeds.controller.js";
import { personalFeedEntry, publicFeedEntry, type FeedEventRow, type PersonalFeedRow } from "./feed-entries.js";

const token = "T".repeat(43);

const baseEvent: FeedEventRow & { assignmentLockedAt: Date | null } = {
  id: "e1",
  guildId: "g1",
  channelId: "c1",
  messageId: "m1",
  title: "Friday D&D",
  description: "Bring dice",
  gameSystem: "D&D",
  status: "SIGNUP_OPEN",
  startAt: new Date("2026-12-12T23:00:00Z"),
  endAt: new Date("2026-12-13T03:00:00Z"),
  calendarSequence: 0,
  createdAt: new Date("2026-12-01T00:00:00Z"),
  updatedAt: new Date("2026-12-02T00:00:00Z"),
  assignmentLockedAt: null,
};

function feedRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "f1",
    guildId: "g1",
    scope: "GUILD",
    seriesId: null,
    discordUserId: null,
    tokenHash: hashFeedToken(token),
    label: null,
    createdByDiscordId: "111111",
    revokedAt: null,
    lastAccessedAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  };
}

function makeService(opts: { feed?: Record<string, unknown> | null; events?: unknown[]; seats?: unknown[]; series?: unknown } = {}) {
  const prisma = {
    client: {
      calendarFeed: {
        findUnique: vi.fn().mockResolvedValue(opts.feed === undefined ? feedRow() : opts.feed),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: "new", createdAt: new Date(), ...data }),
        ),
        update: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      eventSeries: {
        findFirst: vi.fn().mockResolvedValue(opts.series ?? null),
        findMany: vi.fn().mockResolvedValue([]),
      },
      guildSettings: { findUnique: vi.fn().mockResolvedValue({ name: "Game Store" }) },
      event: { findMany: vi.fn().mockResolvedValue(opts.events ?? [baseEvent]) },
      assignment: { findMany: vi.fn().mockResolvedValue(opts.seats ?? []) },
      $transaction: vi.fn().mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops)),
    },
  };
  return { svc: new CalendarFeedsService(prisma as never), prisma };
}

describe("CalendarFeedsService tokens (P04)", () => {
  it("stores only a hash and returns the working link once", async () => {
    process.env.PUBLIC_BASE_URL = "https://rsvp.example.com/";
    const { svc, prisma } = makeService();
    const result = await svc.createFeed(
      { guildId: "g1", scope: "GUILD", label: "Store", createdByDiscordId: "111111" },
      "g1",
    );
    const urlToken = /calendar\/([A-Za-z0-9_-]{43})\.ics$/.exec(result.url)?.[1];
    expect(urlToken).toBeDefined();
    expect(result.url.startsWith("https://rsvp.example.com/api/v1/calendar/")).toBe(true);
    expect(result.webcalUrl.startsWith("webcal://rsvp.example.com/")).toBe(true);
    const stored = prisma.client.calendarFeed.create.mock.calls[0][0].data;
    expect(stored.tokenHash).toBe(hashFeedToken(urlToken!));
    expect(JSON.stringify(stored)).not.toContain(urlToken);
    expect(prisma.client.calendarFeed.create.mock.calls[0][0].select).not.toHaveProperty("tokenHash");
  });

  it("refuses a feed for another server, and a series from another server", async () => {
    const { svc } = makeService({ series: null });
    await expect(
      svc.createFeed({ guildId: "g2", scope: "GUILD", createdByDiscordId: "111111" }, "g1"),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      svc.createFeed({ guildId: "g1", scope: "SERIES", seriesId: "s-other", createdByDiscordId: "111111" }, "g1"),
    ).rejects.toThrow(NotFoundException);
  });

  it("serves the feed for a valid token, looked up by hash", async () => {
    const { svc, prisma } = makeService();
    const ics = await svc.renderFeed(`${token}.ics`);
    expect(prisma.client.calendarFeed.findUnique).toHaveBeenCalledWith({ where: { tokenHash: hashFeedToken(token) } });
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("UID:event-e1@artemis");
    const where = prisma.client.event.findMany.mock.calls[0][0].where;
    expect(where.guildId).toBe("g1");
    expect(where.messageId).toEqual({ not: null });
    expect(where.status).toEqual({ not: "DRAFT" });
  });

  it("a revoked, unknown or malformed link stops working", async () => {
    await expect(makeService({ feed: feedRow({ revokedAt: new Date() }) }).svc.renderFeed(`${token}.ics`)).rejects.toThrow(
      NotFoundException,
    );
    await expect(makeService({ feed: null }).svc.renderFeed(`${token}.ics`)).rejects.toThrow(NotFoundException);
    const { svc, prisma } = makeService();
    await expect(svc.renderFeed("short.ics")).rejects.toThrow(NotFoundException);
    await expect(svc.renderFeed(`${token}.json`)).rejects.toThrow(NotFoundException);
    expect(prisma.client.calendarFeed.findUnique).not.toHaveBeenCalled();
  });

  it("a series feed is limited to that series in that server", async () => {
    const { svc, prisma } = makeService({
      feed: feedRow({ scope: "SERIES", seriesId: "s1" }),
      series: { name: "Weekly D&D" },
    });
    const ics = await svc.renderFeed(`${token}.ics`);
    expect(prisma.client.eventSeries.findFirst).toHaveBeenCalledWith({
      where: { id: "s1", guildId: "g1" },
      select: { name: true },
    });
    expect(prisma.client.event.findMany.mock.calls[0][0].where.seriesId).toBe("s1");
    expect(ics).toContain("Weekly D&D");
  });

  it("a personal feed reads only that person's own rows", async () => {
    const event = {
      ...baseEvent,
      assignmentLockedAt: new Date("2026-12-12T22:00:00Z"),
      rsvps: [{ status: "GOING", signupVersion: 1, updatedAt: new Date(), participants: [{ id: "p1" }] }],
      tables: [],
    };
    const { svc, prisma } = makeService({
      feed: feedRow({ scope: "PERSONAL", discordUserId: "222222" }),
      events: [event],
      seats: [{ eventId: "e1", status: "CONFIRMED_SEATED", updatedAt: new Date(), eventTable: { title: "Table A" } }],
    });
    const ics = await svc.renderFeed(`${token}.ics`);
    const query = prisma.client.event.findMany.mock.calls[0][0];
    expect(query.where.guildId).toBe("g1");
    expect(query.select.rsvps.where).toEqual({ primaryDiscordUserId: "222222" });
    expect(prisma.client.assignment.findMany.mock.calls[0][0].where.eventParticipantId).toEqual({ in: ["p1"] });
    expect(ics).toContain("UID:event-e1-me@artemis");
    expect(ics).toContain("Your table: Table A");
  });

  it("making a new personal link turns off the old one", async () => {
    const { svc, prisma } = makeService();
    await svc.createPersonal("g1", "222222");
    expect(prisma.client.calendarFeed.updateMany).toHaveBeenCalledWith({
      where: { guildId: "g1", scope: "PERSONAL", discordUserId: "222222", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it("revoking checks the server", async () => {
    const { svc, prisma } = makeService();
    prisma.client.calendarFeed.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(svc.revokeFeed("f1", "g2")).rejects.toThrow(NotFoundException);
    expect(prisma.client.calendarFeed.updateMany.mock.calls[0][0].where).toMatchObject({ id: "f1", guildId: "g2" });
  });
});

describe("calendar entries (P04)", () => {
  it("public entries keep the UID across edits and raise the sequence", () => {
    const before = publicFeedEntry(baseEvent);
    const after = publicFeedEntry({ ...baseEvent, startAt: new Date("2026-12-13T00:00:00Z"), calendarSequence: 1 });
    expect(after.uid).toBe(before.uid);
    expect(after.sequence).toBeGreaterThan(before.sequence);
  });

  it("cancelled events stay in the feed as cancelled", () => {
    expect(publicFeedEntry({ ...baseEvent, status: "CANCELLED", calendarSequence: 2 }).status).toBe("CANCELLED");
  });

  const going: PersonalFeedRow = {
    event: baseEvent,
    rsvp: { status: "GOING", signupVersion: 1, updatedAt: new Date("2026-12-03T00:00:00Z") },
    hostedTableTitle: null,
    releasedSeat: null,
  };

  it("does not show a seat before seating is released", () => {
    const entry = personalFeedEntry({
      ...going,
      releasedSeat: { status: "CONFIRMED_SEATED", tableTitle: "Secret Table", updatedAt: new Date() },
    });
    expect(entry.description).not.toContain("Secret Table");
    expect(entry.description).toContain("Tables are posted closer to the start.");
  });

  it("shows the person's own released seat and nothing about anyone else", () => {
    const entry = personalFeedEntry({
      ...going,
      event: { ...baseEvent, assignmentLockedAt: new Date("2026-12-12T22:00:00Z") },
      releasedSeat: { status: "CONFIRMED_SEATED", tableTitle: "Table A", updatedAt: new Date() },
    });
    expect(entry.description).toContain("Your table: Table A");
    // The entry type has no field that could carry guests or other members.
    expect(Object.keys(entry).sort()).toEqual(
      ["created", "description", "endAt", "lastModified", "sequence", "startAt", "status", "summary", "uid", "url"].sort(),
    );
  });

  it("a cancelled signup becomes a cancelled entry, and re-joining raises the sequence again", () => {
    const active = personalFeedEntry(going);
    const cancelled = personalFeedEntry({ ...going, rsvp: { ...going.rsvp!, status: "CANCELLED" } });
    const rejoined = personalFeedEntry({ ...going, rsvp: { ...going.rsvp!, signupVersion: 2 } });
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.uid).toBe(active.uid);
    expect(cancelled.sequence).toBeGreaterThan(active.sequence);
    expect(rejoined.sequence).toBeGreaterThan(cancelled.sequence);
    expect(rejoined.status).toBe("CONFIRMED");
  });

  it("waitlisted signups are tentative; hosts see their table", () => {
    expect(personalFeedEntry({ ...going, rsvp: { ...going.rsvp!, status: "WAITLISTED" } }).status).toBe("TENTATIVE");
    const host = personalFeedEntry({ ...going, rsvp: null, hostedTableTitle: "Curse of the Crypt" });
    expect(host.status).toBe("CONFIRMED");
    expect(host.description).toContain("You're running: Curse of the Crypt");
  });
});

describe("CalendarFeedsController (P04)", () => {
  it("personal routes need the actor header", () => {
    const controller = new CalendarFeedsController({ personalStatus: vi.fn() } as never);
    expect(() => controller.personalStatus("g1", undefined)).toThrow(BadRequestException);
    expect(() => controller.personalStatus(undefined, "222222")).toThrow(BadRequestException);
  });
});

describe("CalendarPublicController (P04)", () => {
  it("sets the calendar type only for a feed that exists", async () => {
    const { CalendarPublicController } = await import("./calendar-feeds.controller.js");
    const header = vi.fn();
    const ok = new CalendarPublicController({ renderFeed: vi.fn().mockResolvedValue("BEGIN:VCALENDAR") } as never);
    await expect(ok.feed("x.ics", { header })).resolves.toBe("BEGIN:VCALENDAR");
    expect(header).toHaveBeenCalledWith("content-type", "text/calendar; charset=utf-8");

    header.mockClear();
    const missing = new CalendarPublicController({
      renderFeed: vi.fn().mockRejectedValue(new NotFoundException("Calendar not found")),
    } as never);
    await expect(missing.feed("x.ics", { header })).rejects.toThrow(NotFoundException);
    expect(header).not.toHaveBeenCalled();
  });
});

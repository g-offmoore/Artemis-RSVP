import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventSeriesService } from "./event-series.service.js";

// Q02: spec-driven generation and scoped schedule edits.

const tz = "America/New_York";
const now = new Date("2026-12-04T15:00:00Z");

function seriesRow(over: Record<string, unknown> = {}) {
  return {
    id: "s1",
    guildId: "g1",
    recurrenceRule: "SPEC",
    recurrenceSpec: null,
    recurrenceAnchorAt: null,
    recurrenceRevision: 3,
    defaultStartHour: 18,
    defaultStartMinute: 0,
    defaultDurationMinutes: 240,
    defaultChannelId: "ch1",
    defaultGameSystem: "D&D",
    defaultTitle: "Night",
    defaultDescription: null,
    defaultImageUrl: null,
    defaultCapacity: null,
    shortageAlertHoursBefore: null,
    signupOpenHoursBefore: 168,
    signupCloseHoursBefore: 1,
    attendeeReminderOffsetsMinutes: [1440],
    attendeeReminderText: null,
    name: "Night",
    createdByDiscordId: "u1",
    eventType: { name: "Default", kind: "TTRPG" },
    ...over,
  };
}

function setup(series: Record<string, unknown>, opts: { latestKey?: string; events?: unknown[]; detached?: number } = {}) {
  const creates: Array<{ title: string; gameSystem: string; startAt: string; key?: string; revision?: number }> = [];
  const prisma = {
    client: {
      eventSeries: {
        findUnique: vi.fn().mockResolvedValue(series),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockImplementation((a: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...series, ...a.data, recurrenceRevision: (series.recurrenceRevision as number) + 1 }),
        ),
      },
      guildSettings: { findUnique: vi.fn().mockResolvedValue({ defaultTimezone: tz }) },
      event: {
        findFirst: vi.fn().mockImplementation((a: { where: { id?: string } }) =>
          Promise.resolve(a.where.id ? { startAt: new Date("2026-12-11T23:00:00Z") } : opts.latestKey ? { occurrenceKey: opts.latestKey } : null),
        ),
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue(opts.events ?? []),
        count: vi.fn().mockResolvedValue(opts.detached ?? 0),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    },
  };
  const events = {
    create: vi.fn().mockImplementation(
      (a: { title: string; gameSystem: string; startAt: string }, o: { occurrenceKey?: string; seriesRevision?: number }) => {
        creates.push({ title: a.title, gameSystem: a.gameSystem, startAt: a.startAt, key: o.occurrenceKey, revision: o.seriesRevision });
        return { id: `ev-${creates.length}`, startAt: new Date(a.startAt) };
      },
    ),
    update: vi.fn().mockResolvedValue({}),
  };
  const posts = { publishEventPost: vi.fn().mockResolvedValue({}) };
  const svc = new EventSeriesService(prisma as never, events as never, posts as never);
  return { svc, prisma, events, posts, creates };
}

describe("series recurrence (Q02)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => vi.useRealTimers());

  it("generates from a spec with skips and alternating programs, in the spec's time zone", async () => {
    const spec = {
      v: 1,
      freq: "WEEKLY",
      interval: 1,
      weekdays: ["FRI"],
      startDate: "2026-12-04",
      timezone: "America/Chicago",
      skipDates: ["2026-12-25"],
      programs: [{ title: "Campaign A" }, { title: "Board games", gameSystem: "Board games" }],
    };
    const { svc, creates } = setup(seriesRow({ recurrenceSpec: spec }));
    const result = await svc.generate("s1", { count: 3 });
    expect(creates.map((c) => c.key)).toEqual(["2026-12-11", "2026-12-18", "2027-01-01"]);
    expect(creates.map((c) => c.title)).toEqual(["Board games", "Campaign A", "Campaign A"]);
    expect(creates[0].gameSystem).toBe("Board games");
    // 18:00 in Chicago is 00:00 UTC the next day.
    expect(creates[0].startAt).toBe("2026-12-12T00:00:00.000Z");
    expect(creates[0].revision).toBe(3);
    expect(result.ended).toBe(false);
  });

  it("stops at the end of the schedule and says so", async () => {
    const spec = { v: 1, freq: "WEEKLY", interval: 1, weekdays: ["FRI"], startDate: "2026-12-04", timezone: tz, until: "2026-12-18" };
    const { svc, creates } = setup(seriesRow({ recurrenceSpec: spec }), { latestKey: "2026-12-11" });
    const result = await svc.generate("s1", { count: 4 });
    expect(creates.map((c) => c.key)).toEqual(["2026-12-18"]);
    expect(result.ended).toBe(true);
  });

  it("previews legacy series without writing an anchor", async () => {
    const { svc, prisma } = setup(seriesRow({ recurrenceRule: "WEEKLY:FRI:2" }));
    const preview = await svc.upcomingSlots("s1", 2);
    expect(preview.slots.map((s) => s.key)).toEqual(["2026-12-11", "2026-12-25"]);
    expect(preview.summary).toBe("Every 2 weeks on Friday");
    expect(prisma.client.eventSeries.updateMany).not.toHaveBeenCalled();
  });

  it("template-only edits change the series and no existing occurrence", async () => {
    const { svc, events, prisma } = setup(seriesRow());
    const out = await svc.updateSchedule("s1", { actorDiscordId: "123456", scope: "TEMPLATE_ONLY", defaultTitle: "New name" }, now);
    expect(out).toMatchObject({ revision: 4, applied: 0 });
    expect(events.update).not.toHaveBeenCalled();
    expect(prisma.client.eventSeries.update.mock.calls[0][0].data).toMatchObject({
      defaultTitle: "New name",
      recurrenceRevision: { increment: 1 },
    });
  });

  it("this-and-following updates later, undetached occurrences and keeps their dates", async () => {
    const targets = [
      { id: "e2", startAt: new Date("2026-12-11T23:00:00Z"), occurrenceKey: "2026-12-11", messageId: "m2" },
      { id: "e3", startAt: new Date("2026-12-18T23:00:00Z"), occurrenceKey: "2026-12-18", messageId: null },
    ];
    const { svc, events, prisma, posts } = setup(seriesRow(), { events: targets, detached: 1 });
    const out = await svc.updateSchedule(
      "s1",
      { actorDiscordId: "123456", scope: "THIS_AND_FOLLOWING", fromEventId: "e2", defaultStartHour: 19, defaultTitle: "Later" },
      now,
    );
    expect(out).toMatchObject({ applied: 2, skippedDetached: 1 });
    expect(prisma.client.event.findMany.mock.calls[0][0].where).toMatchObject({ seriesId: "s1", seriesDetached: false });
    const [id, body, opts] = events.update.mock.calls[0];
    expect(id).toBe("e2");
    expect(body).toMatchObject({ title: "Later", startAt: "2026-12-12T00:00:00.000Z", endAt: "2026-12-12T04:00:00.000Z" });
    expect(opts).toEqual({ fromSeries: true, seriesRevision: 4 });
    expect(posts.publishEventPost).toHaveBeenCalledTimes(1);
  });

  it("needs the starting occurrence for this-and-following", async () => {
    const { svc } = setup(seriesRow());
    await expect(svc.updateSchedule("s1", { actorDiscordId: "123456", scope: "THIS_AND_FOLLOWING" }, now)).rejects.toThrow(
      /occurrence/,
    );
  });
});

describe("occurrence overrides (Q02)", () => {
  async function updateWith(body: Record<string, unknown>, options?: { fromSeries?: boolean }) {
    const { EventsService } = await import("./events.service.js");
    const existing = {
      id: "e1",
      guildId: "g1",
      seriesId: "s1",
      startAt: new Date("2027-01-08T23:00:00Z"),
      endAt: new Date("2027-01-09T03:00:00Z"),
      createdByDiscordId: "u1",
    };
    const update = vi.fn().mockResolvedValue({ ...existing, messageId: null });
    const prisma = { client: { event: { findUnique: vi.fn().mockResolvedValue(existing), update, updateMany: vi.fn() } } };
    const svc = new EventsService(prisma as never, {} as never, {} as never, {} as never, {} as never);
    await svc.update("e1", { actorDiscordId: "123456", ...body }, options);
    return update.mock.calls[0][0].data as Record<string, unknown>;
  }

  it("detaches an occurrence staff edit on its own", async () => {
    expect((await updateWith({ title: "Special one-off" })).seriesDetached).toBe(true);
  });

  it("does not detach for series-driven edits or non-detail changes", async () => {
    expect((await updateWith({ title: "x" }, { fromSeries: true })).seriesDetached).toBeUndefined();
    expect((await updateWith({ attendeeReminderText: "See you" })).seriesDetached).toBeUndefined();
  });
});

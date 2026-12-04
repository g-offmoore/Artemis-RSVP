import { describe, expect, it } from "vitest";
import { DIGEST_LIMITS, digestWeekWindow, weeklyDigestMessage, type DigestEventInput } from "./index.js";

const tz = "America/New_York";

function event(overrides: Partial<DigestEventInput> = {}): DigestEventInput {
  return {
    id: "e1",
    guildId: "g1",
    channelId: "c1",
    messageId: "m1",
    title: "Board game night",
    gameSystem: "Board games",
    status: "SCHEDULED",
    startAt: "2026-12-10T23:00:00Z",
    endAt: "2026-12-11T03:00:00Z",
    eventType: { kind: "GAME_NIGHT", requiresTableAssignment: false, requiresAmbassadors: false },
    capacity: 10,
    participants: [{ participantType: "PRIMARY", rsvpId: "r1" }],
    rsvps: [{ id: "r1", status: "GOING" }],
    ...overrides,
  };
}

describe("digest week window (P07)", () => {
  it("runs Monday to Monday in the guild's time zone", () => {
    // Thursday 2026-12-10, 22:00 New York.
    const { start, end } = digestWeekWindow(new Date("2026-12-11T03:00:00Z"), tz);
    expect(start.toISOString()).toBe("2026-12-07T05:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-14T05:00:00.000Z");
  });

  it("treats late Sunday local time as the same week", () => {
    // Sunday 2026-12-13, 23:30 New York is Monday in UTC.
    const { start } = digestWeekWindow(new Date("2026-12-14T04:30:00Z"), tz);
    expect(start.toISOString()).toBe("2026-12-07T05:00:00.000Z");
  });

  it("handles the DST change", () => {
    // Week of Monday 2027-03-08; DST starts Sunday 2027-03-14.
    const { start, end } = digestWeekWindow(new Date("2027-03-10T17:00:00Z"), tz);
    expect(start.toISOString()).toBe("2027-03-08T05:00:00.000Z");
    expect(end.toISOString()).toBe("2027-03-15T04:00:00.000Z");
  });
});

describe("weekly digest message (P07)", () => {
  const window = digestWeekWindow(new Date("2026-12-09T15:00:00Z"), tz);

  it("lists published events by day with the public spots line and a link", () => {
    const msg = weeklyDigestMessage({ events: [event()], window, timeZone: tz });
    expect(msg.embeds[0].title).toBe("Thursday, Dec 10");
    expect(msg.embeds[0].description).toContain("[Board game night](https://discord.com/channels/g1/c1/m1)");
    expect(msg.embeds[0].description).toContain("1/10");
    expect(msg.allowed_mentions).toEqual({ parse: [] });
  });

  it("leaves out drafts, unposted events and other weeks", () => {
    const msg = weeklyDigestMessage({
      events: [
        event({ id: "d", status: "DRAFT" }),
        event({ id: "u", messageId: null }),
        event({ id: "n", startAt: "2026-12-15T23:00:00Z" }),
      ],
      window,
      timeZone: tz,
    });
    expect(msg.embeds).toEqual([{ title: "No events this week", description: expect.any(String) }]);
  });

  it("strikes through cancelled events instead of linking them", () => {
    const msg = weeklyDigestMessage({ events: [event({ status: "CANCELLED" })], window, timeZone: tz });
    expect(msg.embeds[0].description).toContain("~~Board game night~~");
    expect(msg.embeds[0].description).toContain("Cancelled");
  });

  it("never shows who signed up", () => {
    const msg = weeklyDigestMessage({ events: [event({ title: "Night" })], window, timeZone: tz });
    expect(JSON.stringify(msg)).not.toMatch(/Players:|Guests:|Waitlist/);
  });

  it("keeps titles from breaking the link", () => {
    const msg = weeklyDigestMessage({ events: [event({ title: "[Night](http://evil)" })], window, timeZone: tz });
    expect(msg.embeds[0].description).toContain("[Nighthttp://evil](");
  });

  it("stays within Discord's limits and says how many were left out", () => {
    const many = Array.from({ length: 200 }, (_, i) =>
      event({ id: `e${i}`, messageId: `m${i}`, title: `Event number ${i} with a fairly long name`, startAt: new Date(window.start.getTime() + (i % 7) * 86400000 + 3600000 * 12).toISOString() }),
    );
    const msg = weeklyDigestMessage({ events: many, window, timeZone: tz });
    const total = msg.content.length + msg.embeds.reduce((n, e) => n + e.title.length + e.description.length, 0);
    expect(msg.embeds.length).toBeLessThanOrEqual(DIGEST_LIMITS.maxEmbeds);
    expect(total).toBeLessThan(6000);
    expect(msg.embeds.every((e) => e.description.length <= 4096)).toBe(true);
    expect(msg.embeds.at(-1)!.description).toMatch(/and \d+ more/);
  });
});

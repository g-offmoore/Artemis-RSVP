import { describe, expect, it } from "vitest";
import { EventDateTimeInputError, describeEventTime, parseNaturalEventTime } from "./index.js";

const tz = "America/New_York";
// Friday 2026-12-04, 10:00 in New York.
const now = new Date("2026-12-04T15:00:00Z");

function parse(text: string, extra: { now?: Date; timeZone?: string; defaultDurationMinutes?: number } = {}) {
  return parseNaturalEventTime({ text, now: extra.now ?? now, timeZone: extra.timeZone ?? tz, ...extra });
}

describe("parseNaturalEventTime (P03)", () => {
  it('"fri 6pm" is tonight in the server zone, with the default length', () => {
    const r = parse("fri 6pm");
    expect(r.startAt.toISOString()).toBe("2026-12-04T23:00:00.000Z");
    expect(r.durationMinutes).toBe(240);
    expect(r.local).toEqual({ date: "2026-12-04", startTime: "18:00", endTime: "22:00" });
  });

  it('"next saturday 1pm for 4h" reads the length from "for 4h"', () => {
    const r = parse("next saturday 1pm for 4h");
    expect(r.local.startTime).toBe("13:00");
    expect(r.durationMinutes).toBe(240);
    expect(r.endAt.getTime() - r.startAt.getTime()).toBe(4 * 3600_000);
    expect(r.startAt.getTime()).toBeGreaterThan(now.getTime());
  });

  it("uses an end time range and wraps past midnight", () => {
    expect(parse("dec 12 6-10pm").local).toEqual({ date: "2026-12-12", startTime: "18:00", endTime: "22:00" });
    const late = parse("dec 12 11pm-2am");
    expect(late.durationMinutes).toBe(180);
    expect(describeEventTime(late)).toContain("(next day)");
  });

  it("interprets the same words in the server's zone, not the process zone", () => {
    const chicago = parse("fri 6pm", { timeZone: "America/Chicago" });
    expect(chicago.startAt.toISOString()).toBe("2026-12-05T00:00:00.000Z");
  });

  it("uses the series default length when none is given", () => {
    expect(parse("sat 1pm", { defaultDurationMinutes: 180 }).durationMinutes).toBe(180);
  });

  it("rejects a written timezone that differs from the server zone", () => {
    expect(() => parse("sat 6pm PST")).toThrow(/different timezone/);
    expect(parse("sat 6pm EST").local.startTime).toBe("18:00");
  });

  it("rejects a time skipped by the spring-forward clock change", () => {
    expect(() => parse("mar 14 2027 2:30am", {})).toThrow(/doesn't exist/);
  });

  it("rejects a time repeated by the fall-back clock change", () => {
    expect(() => parse("nov 7 2027 1:30am")).toThrow(/happens twice/);
  });

  it.each([
    ["", /Describe when/],
    ["sometime soon", /couldn't find/],
    ["tomorrow", /start time/],
    ["6pm", /Include a day/],
    ["sat 7pm and sun 3pm", /more than one/],
    ["dec 12 6-10pm for 2h", /not both/],
    ["sat 1pm for 15m", /between/],
    ["sat 1pm for 13h", /between/],
  ])("rejects %j", (text, message) => {
    expect(() => parse(text)).toThrow(EventDateTimeInputError);
    expect(() => parse(text)).toThrow(message);
  });

  it("rejects a start that has passed", () => {
    expect(() => parse("dec 4 2026 9am")).toThrow(/already passed/);
  });

  it("rejects an invalid timezone", () => {
    expect(() => parse("sat 1pm", { timeZone: "Mars/Olympus" })).toThrow(/not a valid timezone/);
  });

  it("describes the result in plain words", () => {
    expect(describeEventTime(parse("dec 12 6-10pm"))).toBe(
      "Sat, Dec 12, 2026, 6:00 PM – 10:00 PM America/New_York (4 hours)",
    );
  });
});

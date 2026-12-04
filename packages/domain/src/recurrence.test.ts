import { describe, expect, it } from "vitest";
import { makeDateInTimezone } from "./index.js";
import { describeRecurrence, isSlot, legacySpec, nextSlots, recurrenceSpecSchema, type RecurrenceSpec } from "./recurrence.js";

const tz = "America/New_York";
const spec = (s: Record<string, unknown>): RecurrenceSpec =>
  recurrenceSpecSchema.parse({ v: 1, interval: 1, timezone: tz, ...s });
const keys = (s: RecurrenceSpec, after: string | null, n: number) => nextSlots(s, after, n).map((x) => x.key);

describe("recurrence (Q02)", () => {
  it("keeps legacy weekly and biweekly rules on the same dates", () => {
    // 2026-12-04 is a Friday.
    expect(keys(legacySpec("WEEKLY:FRI", "2026-12-04", tz), "2026-12-04", 3)).toEqual(["2026-12-11", "2026-12-18", "2026-12-25"]);
    expect(keys(legacySpec("WEEKLY:FRI:2", "2026-12-04", tz), "2026-12-04", 3)).toEqual(["2026-12-18", "2027-01-01", "2027-01-15"]);
  });

  it("does several weekdays every other week", () => {
    const s = spec({ freq: "WEEKLY", interval: 2, weekdays: ["MON", "THU"], startDate: "2026-12-07" });
    expect(keys(s, null, 4)).toEqual(["2026-12-07", "2026-12-10", "2026-12-21", "2026-12-24"]);
    expect(describeRecurrence(s)).toBe("Every 2 weeks on Monday and Thursday");
  });

  it("only uses a fifth weekday in months that have one", () => {
    const s = spec({ freq: "MONTHLY", monthly: { mode: "NTH", nth: 5, weekday: "FRI" }, startDate: "2026-01-01" });
    // 2026 months with five Fridays: Jan, May, Jul, Oct.
    expect(keys(s, null, 4)).toEqual(["2026-01-30", "2026-05-29", "2026-07-31", "2026-10-30"]);
  });

  it("handles the last weekday and month ends", () => {
    const last = spec({ freq: "MONTHLY", monthly: { mode: "NTH", nth: -1, weekday: "TUE" }, startDate: "2026-01-01" });
    expect(keys(last, null, 2)).toEqual(["2026-01-27", "2026-02-24"]);
    const d31 = spec({ freq: "MONTHLY", monthly: { mode: "DAY", day: 31 }, startDate: "2026-01-01" });
    expect(keys(d31, null, 3)).toEqual(["2026-01-31", "2026-03-31", "2026-05-31"]);
    const end = spec({ freq: "MONTHLY", monthly: { mode: "DAY", day: -1 }, startDate: "2026-01-01" });
    expect(keys(end, null, 3)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
  });

  it("lands a Feb 29 yearly series only on leap years", () => {
    const s = spec({ freq: "YEARLY", startDate: "2028-02-29" });
    expect(keys(s, null, 2)).toEqual(["2028-02-29", "2032-02-29"]);
  });

  it("never generates skipped dates and keeps programs aligned", () => {
    const s = spec({
      freq: "WEEKLY",
      weekdays: ["FRI"],
      startDate: "2026-12-04",
      skipDates: ["2026-12-25"],
      programs: [{ title: "Campaign A" }, { title: "Campaign B" }],
    });
    const slots = nextSlots(s, null, 4);
    expect(slots.map((x) => x.key)).toEqual(["2026-12-04", "2026-12-11", "2026-12-18", "2027-01-01"]);
    expect(slots.map((x) => x.program?.title)).toEqual(["Campaign A", "Campaign B", "Campaign A", "Campaign A"]);
    expect(isSlot(s, "2026-12-25")).toBe(false);
  });

  it("stops at until and count (count includes skipped dates)", () => {
    expect(keys(spec({ freq: "DAILY", startDate: "2026-12-01", until: "2026-12-03" }), null, 10)).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
    ]);
    const counted = spec({ freq: "DAILY", startDate: "2026-12-01", count: 3, skipDates: ["2026-12-02"] });
    expect(keys(counted, null, 10)).toEqual(["2026-12-01", "2026-12-03"]);
  });

  it("keeps the wall-clock time across DST", () => {
    const s = spec({ freq: "WEEKLY", weekdays: ["SAT"], startDate: "2027-03-06" });
    const [before, after] = keys(s, null, 2); // DST starts 2027-03-14
    const at = (k: string) => {
      const [y, m, d] = k.split("-").map(Number);
      return makeDateInTimezone(y, m, d, 18, 0, tz);
    };
    const hour = (date: Date) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hour12: false }).format(date);
    expect(hour(at(before))).toBe("18");
    expect(hour(at(after))).toBe("18");
    expect(at(after).getTime() - at(before).getTime()).toBe(7 * 86_400_000);
  });

  it("rejects incomplete specs", () => {
    expect(() => spec({ freq: "WEEKLY", startDate: "2026-12-04" })).toThrow(/weekday/);
    expect(() => spec({ freq: "MONTHLY", startDate: "2026-12-04" })).toThrow(/day of the month/);
    expect(() => spec({ freq: "DAILY", startDate: "2026-12-04", timezone: "Mars/Base" })).toThrow();
  });
});

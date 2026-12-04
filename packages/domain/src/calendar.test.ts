import { describe, expect, it } from "vitest";
import ICAL from "ical.js";
import { buildIcsCalendar, escapeText, eventUid, foldLine, type IcsEvent } from "./index.js";

const base: IcsEvent = {
  uid: eventUid("e1", "public"),
  startAt: new Date("2026-12-12T23:00:00Z"),
  endAt: new Date("2026-12-13T03:00:00Z"),
  summary: "Friday D&D; bring dice, snacks \\ more",
  description: "Line one\nLine two — ünïcödé 🐉 ".repeat(6),
  location: "Store, Back room",
  url: "https://discord.com/channels/1/2/3",
  status: "CONFIRMED",
  sequence: 2,
  created: new Date("2026-12-01T10:00:00Z"),
  lastModified: new Date("2026-12-03T10:00:00Z"),
};

function parse(ics: string) {
  const component = new ICAL.Component(ICAL.parse(ics));
  return component.getAllSubcomponents("vevent").map((v) => new ICAL.Event(v));
}

describe("buildIcsCalendar (P04)", () => {
  it("parses with an independent calendar parser and round-trips the fields", () => {
    const ics = buildIcsCalendar({ name: "Store events", events: [base] });
    const [event] = parse(ics);
    expect(event.uid).toBe("event-e1@artemis");
    expect(event.summary).toBe(base.summary);
    expect(event.description).toBe(base.description);
    expect(event.location).toBe(base.location);
    expect(event.startDate.toJSDate().toISOString()).toBe(base.startAt.toISOString());
    expect(event.endDate.toJSDate().toISOString()).toBe(base.endAt.toISOString());
    expect(event.sequence).toBe(2);
  });

  it("uses CRLF, folds long lines at 75 octets, and never splits a character", () => {
    const ics = buildIcsCalendar({ name: "Store events", events: [base] });
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
    for (const line of ics.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(ics).not.toContain("�");
  });

  it("keeps a cancelled event, with the same UID and a higher sequence", () => {
    const ics = buildIcsCalendar({
      name: "x",
      events: [{ ...base, status: "CANCELLED", sequence: 3 }],
    });
    const [event] = parse(ics);
    expect(event.uid).toBe(base.uid);
    expect(event.component.getFirstPropertyValue("status")).toBe("CANCELLED");
    expect(event.sequence).toBe(3);
  });

  it("is byte-identical for an unchanged event (stable DTSTAMP)", () => {
    const a = buildIcsCalendar({ name: "x", events: [base] });
    const b = buildIcsCalendar({ name: "x", events: [base] });
    expect(a).toBe(b);
  });

  it("escapes text and strips control characters", () => {
    expect(escapeText("a;b,c\\d\r\ne\u0007")).toBe("a\\;b\\,c\\\\d\\ne");
  });

  it("folds only long lines", () => {
    expect(foldLine("SHORT:x")).toBe("SHORT:x");
    expect(foldLine("X".repeat(80))).toBe(`${"X".repeat(75)}\r\n ${"X".repeat(5)}`);
  });

  it("gives personal entries a different UID than public ones", () => {
    expect(eventUid("e1", "personal")).not.toBe(eventUid("e1", "public"));
  });
});

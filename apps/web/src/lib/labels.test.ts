import { describe, expect, it } from "vitest";
import { assignmentLabel, eventStatusLabel, humanize } from "./labels";
import { formatDateTime, formatRange, relativeTime } from "./format";

describe("labels", () => {
  it("never shows raw enum names", () => {
    expect(assignmentLabel("PROJECTED_WAITLISTED")).toBe("Waitlist (projected)");
    expect(humanize("SIGNUP_OPEN")).toBe("Signup open");
    expect(humanize(undefined)).toBe("");
  });

  it("flags scheduled events with no Discord post", () => {
    expect(eventStatusLabel({ status: "SCHEDULED" })).toEqual({ label: "Not posted yet", tone: "warn" });
    expect(eventStatusLabel({ status: "SCHEDULED", messageId: "1" }).label).toBe("Posted");
    expect(eventStatusLabel({ status: "CANCELLED", messageId: "1" }).label).toBe("Cancelled");
  });
});

describe("format", () => {
  const start = "2026-12-11T23:00:00Z";
  it("shows local time with the zone", () => {
    expect(formatDateTime(start, "America/New_York")).toBe("Fri, Dec 11, 6:00 PM EST");
  });
  it("collapses a same-day range", () => {
    expect(formatRange(start, "2026-12-12T03:00:00Z", "America/New_York")).toBe("Fri, Dec 11 · 6:00 to 10:00 PM EST");
    expect(formatRange("2026-12-11T16:00:00Z", "2026-12-11T19:00:00Z", "America/New_York")).toBe(
      "Fri, Dec 11 · 11:00 AM to 2:00 PM EST",
    );
  });
  it("speaks relative time coarsely", () => {
    expect(relativeTime("2026-12-11T00:00:00Z", "2026-12-05T00:00:00Z")).toBe("in 6 days");
    expect(relativeTime("2026-12-04T22:00:00Z", "2026-12-05T00:00:00Z")).toBe("2 hours ago");
  });
});

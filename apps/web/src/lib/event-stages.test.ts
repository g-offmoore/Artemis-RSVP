import { describe, expect, it } from "vitest";
import { eventStages } from "./event-stages";

const base = {
  startAt: "2026-12-11T23:00:00Z",
  endAt: "2026-12-12T03:00:00Z",
  seated: true,
  takesAttendance: true,
  now: Date.parse("2026-12-05T17:00:00Z"),
};

describe("eventStages", () => {
  it("puts a draft at the posting step", () => {
    const { current, stages } = eventStages({ ...base, status: "DRAFT" });
    expect(current).toBe("draft");
    expect(stages.map((s) => s.state)).toEqual(["current", "upcoming", "upcoming", "upcoming", "upcoming"]);
  });

  it("treats a scheduled event with no post as not posted (series occurrences)", () => {
    expect(eventStages({ ...base, status: "SCHEDULED" }).current).toBe("posted");
  });

  it("moves to seating once posted, then to the event once locked", () => {
    expect(eventStages({ ...base, status: "SCHEDULED", messageId: "m" }).current).toBe("seating");
    expect(
      eventStages({ ...base, status: "LOCKED", messageId: "m", assignmentLockedAt: "2026-12-10T00:00:00Z" }).current,
    ).toBe("event");
  });

  it("skips seating for unseated events and asks for attendance after start", () => {
    const { stages, current } = eventStages({
      ...base,
      seated: false,
      status: "SCHEDULED",
      messageId: "m",
      now: Date.parse("2026-12-12T04:00:00Z"),
    });
    expect(stages.map((s) => s.id)).toEqual(["draft", "posted", "event", "attendance"]);
    expect(current).toBe("attendance");
  });

  it("marks every stage cancelled for a cancelled event", () => {
    const { stages, current } = eventStages({ ...base, status: "CANCELLED", messageId: "m" });
    expect(current).toBeNull();
    expect(new Set(stages.map((s) => s.state))).toEqual(new Set(["cancelled"]));
  });
});

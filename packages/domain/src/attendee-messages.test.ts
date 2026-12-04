import { describe, expect, it } from "vitest";
import {
  attendeeReminderDeliveryKey,
  attendeeReminderFanoutKey,
  attendeeReminderMessage,
  attendeeReminderOffsetsSchema,
  buildSignupView,
  eventUpdateSchema,
  parseAttendeeReminderKey,
  parseRsvpConfirmationKey,
  rsvpConfirmationDeliveryKey,
  rsvpConfirmationMessage,
  sanitizeOrganizerText,
  signupPanelButtons,
  signupPanelText,
  upcomingReminderOffsets,
  type SignupViewInput,
} from "./index.js";

const now = new Date("2026-12-10T12:00:00Z");
const startAt = new Date("2026-12-12T23:00:00Z");

function view(overrides: Partial<SignupViewInput> = {}, event: Partial<SignupViewInput["event"]> = {}) {
  return buildSignupView({
    now,
    event: { id: "e1", status: "SCHEDULED", gameSystem: "D&D", startAt, allowsGuests: true, ...event },
    rsvp: { status: "GOING", signupRole: "PLAYER", selectedCategory: "HEROIC" },
    primary: { backupDmStatus: null },
    guests: [{ displayName: "Sam" }],
    hostedTable: null,
    assignment: null,
    notifications: { available: true, optionalDms: true, eventMuted: false },
    ...overrides,
  });
}

describe("reminder policy (P02)", () => {
  it("accepts up to three offsets, dedupes and orders them", () => {
    expect(attendeeReminderOffsetsSchema.parse([120, 1440, 120])).toEqual([1440, 120]);
    expect(() => attendeeReminderOffsetsSchema.parse([60, 120, 240, 480])).toThrow();
    expect(() => attendeeReminderOffsetsSchema.parse([10])).toThrow();
    expect(() => attendeeReminderOffsetsSchema.parse([20000])).toThrow();
  });

  it("is accepted on event updates, with empty meaning no reminders", () => {
    const parsed = eventUpdateSchema.parse({ actorDiscordId: "a", attendeeReminderOffsetsMinutes: [] });
    expect(parsed.attendeeReminderOffsetsMinutes).toEqual([]);
  });

  it("never plans a reminder whose time has passed (late signup or late-created event)", () => {
    const soon = new Date(now.getTime() + 3 * 60 * 60_000);
    expect(upcomingReminderOffsets(soon, [1440, 120], now)).toEqual([120]);
    expect(upcomingReminderOffsets(startAt, [1440, 120], now)).toEqual([1440, 120]);
  });
});

describe("delivery keys (P02)", () => {
  it("gives each offset and person its own key", () => {
    const a = attendeeReminderDeliveryKey(attendeeReminderFanoutKey("e1", 1440, startAt), "111");
    const b = attendeeReminderDeliveryKey(attendeeReminderFanoutKey("e1", 120, startAt), "111");
    expect(a).not.toBe(b);
    expect(parseAttendeeReminderKey(a)).toEqual({
      eventId: "e1",
      offsetMinutes: 1440,
      startAtMs: startAt.getTime(),
      discordUserId: "111",
    });
  });

  it("changes when the event is rescheduled", () => {
    const moved = new Date(startAt.getTime() + 60 * 60_000);
    expect(attendeeReminderFanoutKey("e1", 1440, startAt)).not.toBe(attendeeReminderFanoutKey("e1", 1440, moved));
  });

  it("confirms each signup version once", () => {
    const key = rsvpConfirmationDeliveryKey("e1", "111", 2);
    expect(parseRsvpConfirmationKey(key)).toEqual({ signupVersion: 2 });
    expect(key).not.toBe(rsvpConfirmationDeliveryKey("e1", "111", 1));
  });
});

describe("player copy (P02)", () => {
  it("removes mass and user pings from organizer text", () => {
    expect(sanitizeOrganizerText("Hi @everyone and <@123> and <@&456>!")).toBe("Hi @​everyone and  and !");
    expect(sanitizeOrganizerText("   ")).toBeNull();
  });

  it("confirmation names the category, guests, and how to opt out", () => {
    const text = rsvpConfirmationMessage({ eventTitle: "Friday D&D", startAt, view: view() })!;
    expect(text).toContain("**Friday D&D** as **Heroic**");
    expect(text).toContain("Guests: Sam");
    expect(text).toContain("My signup");
  });

  it("waitlisted players never get confirmed-seat language", () => {
    const waitlisted = view(
      { assignment: { status: "CONFIRMED_WAITLISTED", tableTitle: null } },
      { assignmentLockedAt: now },
    );
    const text = attendeeReminderMessage({
      eventTitle: "Friday D&D",
      startAt,
      recipient: { kind: "PLAYER", view: waitlisted },
    })!;
    expect(text).toContain("on the waitlist");
    expect(text).not.toMatch(/you're signed up|your table/i);
  });

  it("seated players see their released table; name-only guests are listed for the owner", () => {
    const seated = view(
      { assignment: { status: "CONFIRMED_SEATED", tableTitle: "Dragon Table" } },
      { assignmentLockedAt: now },
    );
    const text = attendeeReminderMessage({
      eventTitle: "Friday D&D",
      startAt,
      recipient: { kind: "PLAYER", view: seated },
      organizerText: "Bring dice @here",
    })!;
    expect(text).toContain("Your table: **Dragon Table**");
    expect(text).toContain("Your guests: Sam");
    expect(text).toContain("Bring dice @​here");
  });

  it("guests and hosts get their own wording", () => {
    expect(
      attendeeReminderMessage({ eventTitle: "E", startAt, recipient: { kind: "GUEST", ownerName: "Ana" } }),
    ).toContain("as Ana's guest");
    expect(
      attendeeReminderMessage({ eventTitle: "E", startAt, recipient: { kind: "HOST", tableTitle: "T1" } }),
    ).toContain("you're running **T1**");
  });
});

describe("panel notification controls (P02)", () => {
  it("a player can mute this event or stop optional DMs", () => {
    const v = view();
    expect(v.actions).toEqual(expect.arrayContaining(["MUTE_REMINDERS", "OPTIONAL_DMS_OFF"]));
    expect(signupPanelButtons(v).flat().map((b) => b.customId)).toEqual(
      expect.arrayContaining(["panel-remind:e1:off", "panel-dms:e1:off"]),
    );
    expect(signupPanelText(v, (i) => i)).toContain("Reminders for this event: on.");
  });

  it("muted and opted-out states offer the reverse", () => {
    const v = view({ notifications: { available: true, optionalDms: false, eventMuted: true } });
    expect(v.actions).toEqual(expect.arrayContaining(["UNMUTE_REMINDERS", "OPTIONAL_DMS_ON"]));
    expect(signupPanelText(v, (i) => i)).toContain("You'll still get table assignment messages");
  });

  it("shows nothing when the server has attendee DMs off", () => {
    const v = view({ notifications: { available: false, optionalDms: true, eventMuted: false } });
    expect(v.notifications).toBeNull();
    expect(v.actions.some((a) => a.includes("REMINDERS") || a.includes("DMS"))).toBe(false);
  });

  it("no controls once the event has started", () => {
    const v = view({}, { startAt: new Date(now.getTime() - 1000) });
    expect(v.actions).toEqual([]);
  });
});

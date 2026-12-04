import { describe, expect, it } from "vitest";
import {
  EVENT_KINDS,
  EVENT_KIND_PRESETS,
  buildSignupView,
  eventCreateSchema,
  eventPostView,
  eventWording,
  signupPanelButtons,
  signupPanelText,
  type SignupViewInput,
} from "./index.js";

const now = new Date("2026-12-10T12:00:00Z");
const startAt = "2026-12-12T23:00:00Z";

function view(kind: string, overrides: Partial<SignupViewInput> = {}, gameSystem = "Board games") {
  return buildSignupView({
    now,
    event: {
      id: "e1",
      status: "SCHEDULED",
      gameSystem,
      startAt,
      allowsGuests: true,
      eventType: { kind, ...EVENT_KIND_PRESETS[kind as keyof typeof EVENT_KIND_PRESETS].switches },
    },
    rsvp: null,
    primary: null,
    guests: [],
    hostedTable: null,
    assignment: null,
    ...overrides,
  });
}

const ids = (v: ReturnType<typeof buildSignupView>) => signupPanelButtons(v).flat().map((b) => b.customId);

describe("event kind wording", () => {
  it("keeps D&D words for TTRPG events playing D&D", () => {
    const w = eventWording({ kind: "TTRPG" }, "D&D");
    expect(w).toMatchObject({ host: "DM", hosts: "DMs", group: "table", usesCategories: true, seated: true });
  });

  it("uses GM and no Normal/Heroic for other TTRPGs", () => {
    expect(eventWording({ kind: "TTRPG" }, "Daggerheart")).toMatchObject({ host: "GM", usesCategories: false });
  });

  it("never shows Normal/Heroic outside TTRPG, even for a D&D-named game", () => {
    const w = eventWording({ kind: "GAME_NIGHT", usesPlayerCategories: true }, "D&D");
    expect(w).toMatchObject({ host: "Host", usesCategories: false });
  });

  it.each(EVENT_KINDS)("%s preset words match its labels", (kind) => {
    const preset = EVENT_KIND_PRESETS[kind];
    const w = eventWording({ kind, ...preset.switches }, preset.defaultGameSystem);
    expect(w.attendee).toBe(preset.labels.attendee);
    expect(w.group).toBe(preset.labels.group);
    expect(w.hostsEnabled).toBe(preset.switches.requiresAmbassadors);
    expect(w.seated).toBe(preset.switches.requiresTableAssignment);
  });

  it("only the TTRPG preset seats people or uses hosts by default", () => {
    for (const kind of EVENT_KINDS) {
      const { switches } = EVENT_KIND_PRESETS[kind];
      expect(switches.requiresTableAssignment).toBe(kind === "TTRPG");
      expect(switches.requiresAmbassadors).toBe(kind === "TTRPG");
    }
  });

  it("takes custom labels, with singular/plural for irregular words", () => {
    const w = eventWording({ kind: "CLASS", attendeeLabel: "Person/People", hostLabel: "Coach", groupLabel: "Party" });
    expect(w).toMatchObject({ attendee: "Person", attendees: "People", host: "Coach", hosts: "Coaches", groups: "Parties" });
  });

  it("falls back to TTRPG for unknown or missing kinds", () => {
    expect(eventWording(null, "D&D").kind).toBe("TTRPG");
    expect(eventWording({ kind: "NOPE" }).kind).toBe("TTRPG");
  });
});

describe("event type overrides", () => {
  const base = {
    guildId: "g",
    channelId: "c",
    title: "Night",
    startAt: "2026-12-12T23:00:00Z",
    endAt: "2026-12-13T03:00:00Z",
    createdByDiscordId: "u",
  };

  it("fills left-out switches from the chosen kind", () => {
    const parsed = eventCreateSchema.parse({ ...base, eventType: { kind: "GAME_NIGHT" } });
    expect(parsed.eventType).toMatchObject({
      kind: "GAME_NIGHT",
      requiresTableAssignment: false,
      requiresAmbassadors: false,
      allowsGuests: true,
    });
  });

  it("keeps switches staff set explicitly", () => {
    const parsed = eventCreateSchema.parse({ ...base, eventType: { kind: "GAME_NIGHT", requiresAmbassadors: true } });
    expect(parsed.eventType.requiresAmbassadors).toBe(true);
  });

  it("defaults to the TTRPG preset with everything on", () => {
    const parsed = eventCreateSchema.parse(base);
    expect(parsed.eventType).toMatchObject({ kind: "TTRPG", requiresTableAssignment: true, usesPlayerCategories: true });
    expect(parsed.gameSystem).toBeUndefined();
  });

  it("rejects a capacity below one", () => {
    expect(() => eventCreateSchema.parse({ ...base, capacity: 0 })).toThrow();
  });
});

describe("signup panel by kind", () => {
  const going = { rsvp: { status: "GOING", signupRole: "PLAYER", selectedCategory: "MIXED" }, primary: { backupDmStatus: null } };

  it("a game night offers Join but no host signup", () => {
    const v = view("GAME_NIGHT");
    expect(v.actions).toContain("JOIN");
    expect(v.actions).not.toContain("RUN_TABLE");
    expect(ids(v).some((id) => id.startsWith("host:"))).toBe(false);
  });

  it("a signed-up game night player gets no seating or backup-host controls", () => {
    const v = view("GAME_NIGHT", going);
    expect(v.actions).not.toContain("PREFERENCES");
    expect(v.actions).not.toContain("ADD_BACKUP");
    expect(v.actions).toContain("CANCEL_SIGNUP");
    expect(v.assignmentsAt).toBeNull();
  });

  it("a TTRPG player still gets seating preferences and backup DM", () => {
    const v = view("TTRPG", { ...going, rsvp: { ...going.rsvp, selectedCategory: "HEROIC" } }, "D&D");
    expect(v.actions).toEqual(expect.arrayContaining(["PREFERENCES", "ADD_BACKUP"]));
  });

  it("an event with signups off offers no Join", () => {
    const v = buildSignupView({
      now,
      event: { id: "e1", status: "SCHEDULED", gameSystem: "Event", startAt, allowsGuests: false, eventType: { kind: "RSVP", requiresRsvp: false } },
      rsvp: null,
      primary: null,
      guests: [],
      hostedTable: null,
      assignment: null,
    });
    expect(v.actions).not.toContain("JOIN");
  });

  it("the unseated waitlist talks about spots, not seats", () => {
    const v = view("TOURNAMENT", { rsvp: { status: "WAITLISTED", signupRole: "PLAYER", selectedCategory: "MIXED" }, primary: { backupDmStatus: null } });
    const text = signupPanelText(v, (iso) => iso);
    expect(text).toContain("If a spot opens, you'll move up automatically.");
    expect(text).not.toMatch(/seat/i);
  });
});

describe("event post by kind", () => {
  const post = {
    id: "e1",
    title: "Board game night",
    gameSystem: "Board games",
    startAt,
    endAt: "2026-12-13T03:00:00Z",
    eventType: { kind: "GAME_NIGHT", ...EVENT_KIND_PRESETS.GAME_NIGHT.switches },
    capacity: 10,
    participants: [
      { participantType: "PRIMARY", rsvpId: "r1" },
      { participantType: "GUEST", rsvpId: "r1" },
      { participantType: "PRIMARY", rsvpId: "r2" },
    ],
    rsvps: [
      { id: "r1", status: "GOING" },
      { id: "r2", status: "WAITLISTED" },
    ],
  };

  it("counts spots against capacity and leaves the waitlist out", () => {
    const v = eventPostView(post);
    const field = (name: string) => v.embed.fields.find((f) => f.name === name)?.value;
    expect(field("Spots")).toBe("2/10");
    expect(field("Signed up")).toContain("Players: 1");
    expect(field("Signed up")).toContain("Waitlist: 1");
    expect(field("Signed up")).not.toContain("Hosts");
    expect(v.rows.flat().map((b) => b.customId)).toEqual(["join:e1", "me:e1"]);
  });

  it("shows no spots line without a capacity", () => {
    const v = eventPostView({ ...post, capacity: null });
    expect(v.embed.fields.some((f) => f.name === "Spots")).toBe(false);
  });

  it("has no buttons when signups are off", () => {
    const v = eventPostView({ ...post, eventType: { kind: "RSVP", requiresRsvp: false } });
    expect(v.rows).toEqual([]);
  });
});

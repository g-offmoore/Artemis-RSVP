import { describe, expect, it } from "vitest";
import {
  buildSignupView,
  eventPostView,
  signupPanelButtons,
  signupPanelText,
  type SignupViewInput,
} from "./index.js";

const now = new Date("2026-12-10T12:00:00Z");
const startAt = "2026-12-12T23:00:00Z";

function input(overrides: Partial<SignupViewInput> = {}, event: Partial<SignupViewInput["event"]> = {}): SignupViewInput {
  return {
    now,
    event: {
      id: "e1",
      status: "SCHEDULED",
      gameSystem: "D&D",
      startAt,
      allowsGuests: true,
      ...event,
    },
    rsvp: null,
    primary: null,
    guests: [],
    hostedTable: null,
    assignment: null,
    ...overrides,
  };
}

const player = { rsvp: { status: "GOING", signupRole: "PLAYER", selectedCategory: "HEROIC" }, primary: { backupDmStatus: null } };
const backup = {
  rsvp: { status: "GOING", signupRole: "BACKUP_DM", selectedCategory: "NORMAL" },
  primary: { backupDmStatus: "BACKUP_AVAILABLE_AS_PLAYER" },
};
const ids = (view: ReturnType<typeof buildSignupView>) => signupPanelButtons(view).flat().map((b) => b.customId);
const text = (view: ReturnType<typeof buildSignupView>) => signupPanelText(view, (iso) => `[${iso}]`);

describe("buildSignupView (P01)", () => {
  it("no registration: offers category join and running a table", () => {
    const view = buildSignupView(input());
    expect(view.state).toBe("NONE");
    expect(view.actions).toEqual(["JOIN", "RUN_TABLE"]);
    expect(ids(view)).toEqual(["join-cat:e1:NORMAL", "join-cat:e1:HEROIC", "host:e1", "me-calendar:e1", "me-refresh:e1"]);
    expect(text(view)).toContain("Pick how you want to play");
  });

  it("non-D&D events join with one button", () => {
    const view = buildSignupView(input({}, { gameSystem: "Daggerheart" }));
    expect(ids(view)[0]).toBe("join-cat:e1:MIXED");
  });

  it("player: guests, preferences, backup and cancel; no projected table before release", () => {
    const view = buildSignupView({
      ...input(player),
      guests: [{ displayName: "Sam" }],
      assignment: { status: "PROJECTED_SEATED", tableTitle: "Secret table" },
    });
    expect(view.state).toBe("PLAYER");
    expect(view.actions).toEqual(["EDIT_GUESTS", "PREFERENCES", "ADD_BACKUP", "CANCEL_SIGNUP"]);
    expect(view.tableTitle).toBeNull();
    const body = text(view);
    expect(body).toContain("as **Heroic**");
    expect(body).toContain("Guests: Sam");
    expect(body).toContain("Tables are assigned [2026-12-12T22:00:00.000Z]");
    expect(body).not.toContain("Secret table");
  });

  it("player + backup: can withdraw backup availability", () => {
    const view = buildSignupView(input(backup));
    expect(view.state).toBe("PLAYER_BACKUP");
    expect(view.actions).toContain("REMOVE_BACKUP");
    expect(view.actions).not.toContain("ADD_BACKUP");
    expect(text(view)).toContain("backup DM");
  });

  it("backup with a pull in flight cannot withdraw from the panel", () => {
    const view = buildSignupView(input({ ...backup, primary: { backupDmStatus: "BACKUP_PULL_PENDING" } }));
    expect(view.actions).not.toContain("REMOVE_BACKUP");
    expect(view.actions).not.toContain("ADD_BACKUP");
  });

  it("active GM: only edits the table and never sees player controls", () => {
    const view = buildSignupView(
      input({ hostedTable: { title: "Ana's Table", tableType: "HEROIC", softCap: 5, hardCap: 6 } }),
    );
    expect(view.state).toBe("HOST");
    expect(view.actions).toEqual(["EDIT_TABLE"]);
    expect(text(view)).toContain("**Ana's Table** (Heroic, 5 to 6 seats)");
  });

  it("waitlisted after release: plain-language reason, no table", () => {
    const view = buildSignupView({
      ...input(player, { assignmentLockedAt: "2026-12-12T22:00:00Z" }),
      assignment: { status: "CONFIRMED_WAITLISTED", tableTitle: null },
    });
    expect(view.state).toBe("WAITLISTED");
    expect(text(view)).toContain("No Heroic seat is free");
    expect(view.actions).toContain("CANCEL_SIGNUP");
  });

  it("locked: shows the released table and hides preference edits", () => {
    const view = buildSignupView({
      ...input(player, { assignmentLockedAt: "2026-12-12T22:00:00Z" }),
      assignment: { status: "CONFIRMED_SEATED", tableTitle: "Dragon Table" },
    });
    expect(view.tableTitle).toBe("Dragon Table");
    expect(view.actions).not.toContain("PREFERENCES");
    expect(text(view)).toContain("Your table: **Dragon Table**");
  });

  it("signups closed: a registered player can still cancel, nobody can join", () => {
    const closed = { signupClosesAt: "2026-12-09T00:00:00Z" };
    expect(buildSignupView(input(player, closed)).actions).toEqual(["CANCEL_SIGNUP"]);
    expect(buildSignupView(input({}, closed)).actions).toEqual([]);
  });

  it("signups not open yet: says when they open", () => {
    const view = buildSignupView(input({}, { signupOpensAt: "2026-12-11T00:00:00Z" }));
    expect(view.actions).toEqual([]);
    expect(text(view)).toContain("Signups open [2026-12-11T00:00:00.000Z]");
  });

  it("cancelled event: no actions", () => {
    const view = buildSignupView(input(player, { status: "CANCELLED" }));
    expect(view.actions).toEqual([]);
    expect(ids(view)).toEqual(["me-calendar:e1", "me-refresh:e1"]);
    expect(text(view)).toContain("cancelled");
  });

  it("completed event: no actions", () => {
    const view = buildSignupView(input(player, { status: "COMPLETED" }));
    expect(view.phase).toBe("COMPLETED");
    expect(view.actions).toEqual([]);
  });

  it("started event: no actions", () => {
    const view = buildSignupView({ ...input(player, { startAt: "2026-12-10T11:00:00Z" }) });
    expect(view.phase).toBe("STARTED");
    expect(view.actions).toEqual([]);
  });

  it("a staff-removed player is not offered Join", () => {
    const view = buildSignupView(
      input({ rsvp: { status: "REMOVED", signupRole: "PLAYER", selectedCategory: "NORMAL" } }),
    );
    expect(view.actions).toEqual(["RUN_TABLE"]);
    expect(text(view)).toContain("Staff removed your signup");
  });

  it("a player who cancelled can join again", () => {
    const view = buildSignupView(
      input({ rsvp: { status: "CANCELLED", signupRole: "PLAYER", selectedCategory: "NORMAL" } }),
    );
    expect(view.actions).toContain("JOIN");
  });
});

describe("eventPostView (P01)", () => {
  const base = {
    id: "e1",
    title: "Friday D&D",
    gameSystem: "D&D",
    status: "SCHEDULED",
    startAt,
    endAt: "2026-12-13T03:00:00Z",
    tables: [
      { status: "OPEN", softCap: 5, hardCap: 6 },
      { status: "CANCELLED", softCap: 5, hardCap: 6 },
    ],
    participants: [
      { participantType: "PRIMARY", assignmentEligible: true },
      { participantType: "GUEST", assignmentEligible: true },
      { participantType: "PRIMARY", assignmentEligible: false },
    ],
  };

  it("shows three public controls and counts only active signups", () => {
    const view = eventPostView(base);
    expect(view.rows.flat().map((b) => b.customId)).toEqual(["join:e1", "host:e1", "me:e1"]);
    const signed = view.embed.fields.find((f) => f.name === "Signed up")!.value;
    expect(signed).toContain("Players: 1");
    expect(signed).toContain("Guests: 1");
    expect(view.embed.fields.find((f) => f.name === "Seats")!.value).toBe("2/6 across 1 table");
    expect(view.embed.footer).toBe("Event ID: e1");
  });

  // Live test 2026-12-05: a waitlisted party of 3 at a 2-seat table read "3/2".
  const party = {
    ...base,
    tables: [{ status: "OPEN", softCap: 1, hardCap: 2 }],
    participants: [
      { id: "p1", participantType: "PRIMARY", assignmentEligible: true },
      { id: "g1", participantType: "GUEST", assignmentEligible: true },
      { id: "g2", participantType: "GUEST", assignmentEligible: true },
    ],
  };

  it("counts people waitlisted by seating as waiting, not as taking seats", () => {
    const view = eventPostView({
      ...party,
      assignments: ["p1", "g1", "g2"].map((id) => ({ eventParticipantId: id, status: "CONFIRMED_WAITLISTED" })),
    });
    expect(view.embed.fields.find((f) => f.name === "Signed up")!.value).toContain("Waiting for a seat: 3");
    expect(view.embed.fields.find((f) => f.name === "Seats")!.value).toBe("0/2 across 1 table");
  });

  it("uses the current seat when someone moved from the waitlist to a table", () => {
    const view = eventPostView({
      ...party,
      tables: [{ status: "OPEN", softCap: 3, hardCap: 3 }],
      assignments: [
        ...["p1", "g1", "g2"].map((id) => ({ eventParticipantId: id, status: "REMOVED" })),
        ...["p1", "g1", "g2"].map((id) => ({ eventParticipantId: id, status: "CONFIRMED_SEATED" })),
      ],
    });
    expect(view.embed.fields.find((f) => f.name === "Signed up")!.value).not.toContain("Waiting for a seat");
    expect(view.embed.fields.find((f) => f.name === "Seats")!.value).toBe("3/3 across 1 table");
  });

  it("says how many more signed up than there are seats before seating runs", () => {
    const view = eventPostView(party);
    expect(view.embed.fields.find((f) => f.name === "Seats")!.value).toBe("2/2 across 1 table (1 more signed up)");
  });

  it.each(["CANCELLED", "COMPLETED", "ARCHIVED"])("%s posts have no controls", (status) => {
    expect(eventPostView({ ...base, status }).rows).toEqual([]);
  });
});

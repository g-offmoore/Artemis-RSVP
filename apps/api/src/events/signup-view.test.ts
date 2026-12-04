import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { EventsService } from "./events.service.js";
import { EventsController } from "./events.controller.js";
import { discordPostPayload } from "./discord-event-post.service.js";

const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

function makeService(client: Record<string, unknown>) {
  return new EventsService(
    {
      client: {
        guildSettings: { findUnique: vi.fn().mockResolvedValue({ attendeeDmsEnabled: false }) },
        memberNotificationPreference: { findUnique: vi.fn().mockResolvedValue(null) },
        ...client,
      },
    } as never,
    { inc: vi.fn() } as never,
    { sendOpsAlert: vi.fn() } as never,
    {} as never,
    { syncMembership: vi.fn() } as never,
  );
}

function eventRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "e1",
    guildId: "g1",
    status: "SCHEDULED",
    gameSystem: "D&D",
    startAt: future,
    signupOpensAt: null,
    signupClosesAt: null,
    assignmentLockedAt: null,
    assignmentLockOffsetMinutes: null,
    eventType: { allowsGuests: true },
    eligibilityRules: [],
    ...overrides,
  };
}

const rsvpRow = {
  status: "GOING",
  signupRole: "PLAYER",
  selectedCategory: "NORMAL",
  participants: [
    { id: "p1", participantType: "PRIMARY", backupDmStatus: null, displayName: "Ana", assignmentEligible: true },
    { id: "p2", participantType: "GUEST", backupDmStatus: null, displayName: "Sam", assignmentEligible: true },
    { id: "p3", participantType: "GUEST", backupDmStatus: null, displayName: "Old guest", assignmentEligible: false },
  ],
};

describe("EventsService.mySignupView (P01)", () => {
  it("never reads or returns a projected seat before assignments are released", async () => {
    const assignmentFind = vi.fn();
    const svc = makeService({
      event: { findUnique: vi.fn().mockResolvedValue(eventRow()) },
      rSVP: { findUnique: vi.fn().mockResolvedValue(rsvpRow) },
      eventTable: { findFirst: vi.fn().mockResolvedValue(null) },
      assignment: { findFirst: assignmentFind },
    });

    const view = await svc.mySignupView("e1", "123456");
    expect(assignmentFind).not.toHaveBeenCalled();
    expect(view.state).toBe("PLAYER");
    expect(view.tableTitle).toBeNull();
    expect(view.guests).toEqual(["Sam"]);
    expect(JSON.stringify(view)).not.toContain("Old guest");
  });

  it("shows the released table after lock, filtered to the actor's own participant", async () => {
    const assignmentFind = vi
      .fn()
      .mockResolvedValue({ status: "CONFIRMED_SEATED", eventTable: { title: "Dragon Table" } });
    const svc = makeService({
      event: { findUnique: vi.fn().mockResolvedValue(eventRow({ assignmentLockedAt: new Date() })) },
      rSVP: { findUnique: vi.fn().mockResolvedValue(rsvpRow) },
      eventTable: { findFirst: vi.fn().mockResolvedValue(null) },
      assignment: { findFirst: assignmentFind },
    });

    const view = await svc.mySignupView("e1", "123456");
    expect(assignmentFind.mock.calls[0][0].where.eventParticipantId).toBe("p1");
    expect(view.tableTitle).toBe("Dragon Table");
  });
});

describe("EventsController signup/me (P01)", () => {
  const events = { mySignupView: vi.fn().mockResolvedValue({}) };
  const controller = new EventsController(events as never, {} as never, {} as never, {} as never, {} as never, {} as never);

  it("requires the trusted actor header", () => {
    expect(() => controller.mySignup("e1", undefined)).toThrow(BadRequestException);
    expect(() => controller.mySignup("e1", "not-a-discord-id")).toThrow(BadRequestException);
  });

  it("looks up only the asserted actor", async () => {
    await controller.mySignup("e1", "123456789012345678");
    expect(events.mySignupView).toHaveBeenCalledWith("e1", "123456789012345678");
  });
});

describe("EventsService.rsvp signup fixes (P01)", () => {
  function rsvpService(existing: Record<string, unknown> | null) {
    const participantUpsert = vi.fn().mockResolvedValue({ id: "p1" });
    const tx = {
      rSVP: {
        findUnique: vi.fn().mockResolvedValueOnce(existing).mockResolvedValue({ id: "r1", participants: [] }),
        upsert: vi.fn().mockResolvedValue({ id: "r1" }),
      },
      playerProfile: { upsert: vi.fn().mockResolvedValue({ id: "pp1" }) },
      eventParticipant: { upsert: participantUpsert },
      auditLog: { create: vi.fn() },
    };
    const svc = makeService({
      event: { findUnique: vi.fn().mockResolvedValue(eventRow()) },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    });
    return { svc, participantUpsert };
  }

  const body = { discordUserId: "123456", displayName: "Ana", selectedCategory: "HEROIC", source: "discord" };

  it("does not let a staff-removed player re-join", async () => {
    const { svc } = rsvpService({ status: "REMOVED", signupRole: "PLAYER" });
    await expect(svc.rsvp("e1", body)).rejects.toThrow(ForbiddenException);
  });

  it("re-joining after a cancel makes the player eligible for seating again", async () => {
    const { svc, participantUpsert } = rsvpService({ status: "CANCELLED", signupRole: "PLAYER" });
    await svc.rsvp("e1", body);
    expect(participantUpsert.mock.calls[0][0].update).toMatchObject({
      assignmentEligible: true,
      attendanceEligible: true,
    });
  });

  it("switching back to player clears backup availability", async () => {
    const { svc, participantUpsert } = rsvpService({ status: "GOING", signupRole: "BACKUP_DM" });
    await svc.rsvp("e1", { ...body, signupRole: "PLAYER" });
    expect(participantUpsert.mock.calls[0][0].update.backupDmStatus).toBeNull();
  });
});

describe("discordPostPayload (P01)", () => {
  it("renders the shared post view with the three public controls", () => {
    const payload = discordPostPayload({
      id: "e1",
      title: "Friday",
      gameSystem: "D&D",
      status: "SCHEDULED",
      startAt: future,
      endAt: future,
      tables: [],
      participants: [],
    });
    expect(payload.components[0].components.map((c) => [c.custom_id, c.style])).toEqual([
      ["join:e1", 3],
      ["host:e1", 2],
      ["me:e1", 1],
    ]);
    expect(payload.embeds[0].footer?.text).toBe("Event ID: e1");
  });
});

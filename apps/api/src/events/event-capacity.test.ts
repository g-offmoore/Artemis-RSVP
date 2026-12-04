import { ConflictException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { joinStatus, promoteWaitlist, usesCapacity } from "./event-capacity.js";

const event = (overrides: { capacity?: number | null; seated?: boolean; waitlist?: boolean } = {}) => ({
  id: "e1",
  guildId: "g1",
  capacity: overrides.capacity === undefined ? 4 : overrides.capacity,
  eventType: { requiresTableAssignment: overrides.seated ?? false, usesWaitlist: overrides.waitlist ?? true },
});

function fakeTx(taken: number, waiting: Array<{ id: string; user: string; party: number }> = []) {
  let signupVersion = 1;
  return {
    eventParticipant: { count: vi.fn(async () => taken) },
    rSVP: {
      findMany: vi.fn(async () =>
        waiting.map((w) => ({
          id: w.id,
          primaryDiscordUserId: w.user,
          participants: Array.from({ length: w.party }, (_, i) => ({ id: `${w.id}-${i}` })),
        })),
      ),
      update: vi.fn(async () => ({ signupVersion: ++signupVersion })),
    },
    auditLog: { create: vi.fn(async () => ({})) },
    eventMessageJob: { createMany: vi.fn(async () => ({ count: 1 })) },
  };
}

describe("usesCapacity", () => {
  it("applies only to unseated events with a limit", () => {
    expect(usesCapacity(event())).toBe(true);
    expect(usesCapacity(event({ capacity: null }))).toBe(false);
    expect(usesCapacity(event({ seated: true }))).toBe(false);
  });
});

describe("joinStatus", () => {
  it("lets a party in when it fits", async () => {
    const tx = fakeTx(2);
    await expect(joinStatus(tx as never, event() as never, "u1", 2)).resolves.toBe("GOING");
  });

  it("waitlists a party that doesn't fit", async () => {
    const tx = fakeTx(3);
    await expect(joinStatus(tx as never, event() as never, "u1", 2)).resolves.toBe("WAITLISTED");
  });

  it("refuses when full and there is no waitlist", async () => {
    const tx = fakeTx(4);
    await expect(joinStatus(tx as never, event({ waitlist: false }) as never, "u1", 1)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe("promoteWaitlist", () => {
  it("moves waiting signups up in order and stops at the first that doesn't fit", async () => {
    const tx = fakeTx(1, [
      { id: "r1", user: "a", party: 2 },
      { id: "r2", user: "b", party: 2 },
      { id: "r3", user: "c", party: 1 },
    ]);
    const promoted = await promoteWaitlist(tx as never, event() as never, { confirmations: true });
    // 3 free: a (2) fits, b (2) doesn't, and c must not jump ahead of b.
    expect(promoted).toEqual(["a"]);
    expect(tx.rSVP.update).toHaveBeenCalledTimes(1);
    expect(tx.eventMessageJob.createMany).toHaveBeenCalledTimes(1);
  });

  it("sends no confirmations when attendee DMs are off", async () => {
    const tx = fakeTx(0, [{ id: "r1", user: "a", party: 1 }]);
    await promoteWaitlist(tx as never, event() as never, { confirmations: false });
    expect(tx.eventMessageJob.createMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });
});

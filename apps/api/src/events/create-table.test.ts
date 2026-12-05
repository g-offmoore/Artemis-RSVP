import { describe, expect, it, vi } from "vitest";
import { ConflictException, ForbiddenException } from "@nestjs/common";

// EventsService.createTable: the host's own form edits their table; staff
// adding a table must never overwrite one (live test 2026-12-05).

function makeService(
  opts: { existingTable?: { id: string; title: string } | null; playerRsvp?: boolean; hostRoleIds?: string[] } = {},
) {
  const tx = {
    eventTable: {
      findFirst: vi.fn().mockResolvedValue(opts.existingTable ?? null),
      update: vi.fn().mockImplementation(({ data }) => ({ id: opts.existingTable?.id, ...data })),
      create: vi.fn().mockImplementation(({ data }) => ({ id: "new", ...data })),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    client: {
      event: {
        findUnique: vi.fn().mockResolvedValue({
          id: "ev1",
          guildId: "g1",
          status: "SCHEDULED",
          gameSystem: "D&D",
          eventType: null,
          eligibilityRules: [],
        }),
      },
      guildSettings: {
        findUnique: vi.fn().mockResolvedValue({ ambassadorRoleIds: opts.hostRoleIds ?? [] }),
      },
      rSVP: {
        findUnique: vi.fn().mockResolvedValue(opts.playerRsvp ? { status: "GOING", signupRole: "PLAYER" } : null),
      },
      ambassadorProfile: {
        upsert: vi.fn().mockResolvedValue({ id: "amb1", displayName: "Host Person" }),
      },
      $transaction: vi.fn().mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx)),
    },
  };
  return { prisma, tx };
}

async function build(prisma: unknown) {
  const { EventsService } = await import("./events.service.js");
  return new EventsService(
    prisma as any,
    { inc: vi.fn() } as any,
    { sendOpsAlert: vi.fn() } as any,
    { scheduleEventMessages: vi.fn(), rescheduleEventMessages: vi.fn() } as any,
    { syncMembership: vi.fn() } as any,
  );
}

const body = { ambassadorDiscordId: "host1", title: "Overflow", softCap: 3, hardCap: 3 };

describe("EventsService.createTable", () => {
  it("staff adding a table refuses to replace the host's existing table", async () => {
    const { prisma, tx } = makeService({ existingTable: { id: "t1", title: "Waitlist Test Table" } });
    const svc = await build(prisma);
    await expect(
      svc.createTable("ev1", { ...body, actorDiscordId: "staff1", ifHostHasTable: "reject" }),
    ).rejects.toThrow(ConflictException);
    expect(tx.eventTable.update).not.toHaveBeenCalled();
    expect(tx.eventTable.create).not.toHaveBeenCalled();
  });

  it("the host's own form still edits their table", async () => {
    const { prisma, tx } = makeService({ existingTable: { id: "t1", title: "Old" } });
    const svc = await build(prisma);
    await svc.createTable("ev1", body);
    expect(tx.eventTable.update).toHaveBeenCalled();
    expect(tx.eventTable.create).not.toHaveBeenCalled();
  });

  it("creates a new table when the host has none, crediting the staff member in the audit log", async () => {
    const { prisma, tx } = makeService();
    const svc = await build(prisma);
    const table = await svc.createTable("ev1", { ...body, actorDiscordId: "staff1", ifHostHasTable: "reject" });
    expect(table.id).toBe("new");
    expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({ actorDiscordId: "staff1", action: "table.created" });
  });

  it("names the host, not 'you', when staff pick someone signed up as a player", async () => {
    const { prisma } = makeService({ playerRsvp: true });
    const svc = await build(prisma);
    const attempt = svc.createTable("ev1", {
      ...body,
      ambassadorDisplayName: "Sam",
      actorDiscordId: "staff1",
      ifHostHasTable: "reject",
    });
    await expect(attempt).rejects.toThrow(ForbiddenException);
    await expect(attempt).rejects.toThrow(/Sam is signed up/);
  });

  it("refuses a self-service host without one of the server's GM roles", async () => {
    const { prisma, tx } = makeService({ hostRoleIds: ["gm"] });
    const svc = await build(prisma);
    await expect(svc.createTable("ev1", { ...body, memberDiscordRoleIds: ["player"] })).rejects.toThrow(/DM roles can run a table/);
    expect(tx.eventTable.create).not.toHaveBeenCalled();
  });

  it("lets a member with a GM role host", async () => {
    const { prisma, tx } = makeService({ hostRoleIds: ["gm"] });
    const svc = await build(prisma);
    await svc.createTable("ev1", { ...body, memberDiscordRoleIds: ["gm"] });
    expect(tx.eventTable.create).toHaveBeenCalled();
  });

  it("lets staff on the dashboard give a table to anyone", async () => {
    const { prisma, tx } = makeService({ hostRoleIds: ["gm"] });
    const svc = await build(prisma);
    await svc.createTable("ev1", { ...body, actorDiscordId: "staff1", ifHostHasTable: "reject" });
    expect(tx.eventTable.create).toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";
import { BadRequestException, NotFoundException } from "@nestjs/common";

// EventsService.updateTable: staff change a table's name or size from the
// Discord "Manage event" card.

function makeService(table: Record<string, unknown> | null) {
  const tx = {
    eventTable: { update: vi.fn().mockImplementation(({ data }) => ({ id: "t1", ...data })) },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    client: {
      eventTable: { findFirst: vi.fn().mockResolvedValue(table) },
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

const table = {
  id: "t1",
  title: "Dragon Table",
  softCap: 5,
  hardCap: 6,
  event: { guildId: "g1", status: "SCHEDULED" },
};

describe("EventsService.updateTable", () => {
  it("changes the size and keeps the title", async () => {
    const { prisma, tx } = makeService(table);
    const svc = await build(prisma);
    const result = await svc.updateTable("ev1", "t1", { actorDiscordId: "staff1", softCap: 6, hardCap: 8 });
    expect(result).toMatchObject({ softCap: 6, hardCap: 8 });
    expect(tx.eventTable.update).toHaveBeenCalledWith({ where: { id: "t1" }, data: { softCap: 6, hardCap: 8 } });
    expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({
      action: "table.updated",
      actorDiscordId: "staff1",
      beforeValue: { softCap: 5, hardCap: 6 },
    });
  });

  it("only looks for the table inside this event", async () => {
    const { prisma } = makeService(table);
    const svc = await build(prisma);
    await svc.updateTable("ev1", "t1", { actorDiscordId: "staff1", title: "New name" });
    expect(prisma.client.eventTable.findFirst.mock.calls[0][0].where).toMatchObject({ id: "t1", eventId: "ev1" });
  });

  it("refuses a maximum below the preferred size, using stored values for the side left out", async () => {
    const { prisma, tx } = makeService(table);
    const svc = await build(prisma);
    await expect(svc.updateTable("ev1", "t1", { actorDiscordId: "staff1", hardCap: 4 })).rejects.toThrow(
      BadRequestException,
    );
    expect(tx.eventTable.update).not.toHaveBeenCalled();
  });

  it("says plainly when the table is gone", async () => {
    const { prisma } = makeService(null);
    const svc = await build(prisma);
    await expect(svc.updateTable("ev1", "missing", { actorDiscordId: "staff1", softCap: 3 })).rejects.toThrow(
      NotFoundException,
    );
  });
});

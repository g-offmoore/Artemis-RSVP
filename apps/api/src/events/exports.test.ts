import { describe, expect, it, vi } from "vitest";
import { NotFoundException } from "@nestjs/common";
import { ExportsService } from "./exports.service.js";

const participant = {
  id: "p1",
  displayName: "=cmd|' /C calc'!A0",
  discordUserId: "111",
  participantType: "PRIMARY",
  signupRole: "PLAYER",
  playerCategory: "NORMAL",
  createdAt: new Date("2026-12-01T00:00:00Z"),
  partyOwner: null,
  rsvp: { status: "GOING", signupRole: "PLAYER" },
  assignments: [{ status: "CONFIRMED_SEATED", eventTable: { title: "Table 1", ambassadorProfile: { displayName: "Dee" } } }],
  attendanceRecords: [{ status: "ATTENDED", confirmedByDiscordId: "222", confirmedAt: new Date("2026-12-13T03:00:00Z") }],
};

function setup(opts: { eventInGuild?: boolean; events?: number } = {}) {
  const ids = Array.from({ length: opts.events ?? 1 }, (_, i) => ({ id: `e${i}` }));
  const findMany = vi.fn(async (args: { cursor?: unknown; take: number }) => (args.cursor ? [] : ids.slice(0, args.take)));
  const prisma = {
    client: {
      event: {
        findFirst: vi.fn(async () => (opts.eventInGuild === false ? null : { id: "e0" })),
        findMany,
        findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          title: "Night, with a comma",
          startAt: new Date("2026-12-12T23:00:00Z"),
          participants: [participant],
        })),
      },
      eventSeries: { findFirst: vi.fn(async () => ({ id: "s1" })) },
      auditLog: { create: vi.fn() },
    },
  };
  return { svc: new ExportsService(prisma as never), prisma };
}

const base = { guildId: "g1", actorDiscordId: "99999" };

describe("CSV exports (Q06)", () => {
  it("exports signups with formula injection neutralized and audits it", async () => {
    const { svc, prisma } = setup();
    const result = await svc.export({ ...base, kind: "signups", eventId: "e0" });
    const lines = result.csv.trim().split("\r\n");
    expect(lines[0]).toBe("event_id,event_title,event_start,name,discord_user_id,type,guest_of,role,category,status,signed_up_at");
    expect(lines[1]).toContain('"Night, with a comma"');
    expect(lines[1]).toContain("'=cmd");
    expect(result.rows).toBe(1);
    expect(prisma.client.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: "export.csv", actorDiscordId: "99999" }) }),
    );
  });

  it("exports seating and attendance without private notes or preferences", async () => {
    const { svc } = setup();
    const seating = await svc.export({ ...base, kind: "seating", eventId: "e0" });
    expect(seating.csv).toContain("Table 1,Dee,CONFIRMED_SEATED");
    const attendance = await svc.export({ ...base, kind: "attendance", eventId: "e0" });
    expect(attendance.csv).toContain("ATTENDED,222");
    expect(attendance.csv.split("\r\n")[0]).not.toMatch(/note|prefer|avoid/i);
  });

  it("refuses an event from another server", async () => {
    const { svc } = setup({ eventInGuild: false });
    await expect(svc.export({ ...base, kind: "signups", eventId: "other" })).rejects.toBeInstanceOf(NotFoundException);
  });

  it("requires exactly one scope and a bounded range", async () => {
    const { svc } = setup();
    await expect(svc.export({ ...base, kind: "signups" })).rejects.toThrow();
    await expect(svc.export({ ...base, kind: "signups", eventId: "e0", seriesId: "s1" })).rejects.toThrow();
    await expect(svc.export({ ...base, kind: "signups", from: "2026-01-01", to: "2027-06-01" })).rejects.toThrow();
    await expect(svc.export({ ...base, kind: "signups", from: "2026-12-10", to: "2026-12-01" })).rejects.toThrow();
  });

  it("writes only the header for an empty range", async () => {
    const { svc } = setup({ events: 0 });
    const result = await svc.export({ ...base, kind: "attendance", from: "2026-12-01", to: "2026-12-08" });
    expect(result.rows).toBe(0);
    expect(result.csv.trim().split("\r\n")).toHaveLength(1);
    expect(result.filename).toBe("artemis-attendance-2026-12-01-to-2026-12-08.csv");
  });

  it("pages through many events", async () => {
    const { svc, prisma } = setup({ events: 25 });
    const result = await svc.export({ ...base, kind: "signups", from: "2026-12-01", to: "2026-12-31" });
    expect(result.rows).toBe(25);
    expect(prisma.client.event.findMany).toHaveBeenCalledTimes(2);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiscordRoleService } from "./discord-role.service.js";

// P06: thread/role membership converges after Discord-side breakage.

const metrics = { discordFailures: { inc: vi.fn() } };

type Call = { path: string; method: string; body?: string };

function mockDiscord(responder: (call: Call) => { status: number; body?: string }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method: string; body?: string }) => {
      const call = { path: url.replace("https://discord.com/api/v10", ""), method: init.method, body: init.body };
      calls.push(call);
      const { status, body = "" } = responder(call);
      return { ok: status >= 200 && status < 300, status, text: async () => body };
    }),
  );
  return calls;
}

const event = { id: "e1", guildId: "g1", channelId: "c1", title: "Game night", createdByDiscordId: "9", discordThreadId: "t1" };
const row = { id: "m1", eventId: "e1", discordUserId: "u1", desired: true, attempts: 0, event };

function prismaFor(role: { discordRoleId: string } | null) {
  const updates: Array<Record<string, unknown>> = [];
  const prisma = {
    client: {
      eventDiscordMembership: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row),
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({ id: "m1" }),
        update: vi.fn().mockImplementation((args: { data: Record<string, unknown> }) => {
          updates.push(args.data);
          return Promise.resolve({});
        }),
      },
      eventRole: {
        findUnique: vi.fn().mockResolvedValue(role ? { ...role, deletedAt: null } : null),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      event: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn().mockResolvedValue({ discordThreadId: null }),
        update: vi.fn().mockResolvedValue({}),
      },
      rSVP: { findUnique: vi.fn() },
      eventTable: { findFirst: vi.fn().mockResolvedValue(null) },
    },
  };
  return { prisma, updates };
}

describe("thread recovery (P06)", () => {
  beforeEach(() => {
    process.env.DISCORD_TOKEN = "test-token";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.DISCORD_TOKEN;
  });

  it("reopens an archived thread and adds the member", async () => {
    let first = true;
    const calls = mockDiscord((c) => {
      if (c.method === "PUT" && first) {
        first = false;
        return { status: 400, body: '{"message":"Thread is archived","code":50083}' };
      }
      return { status: c.method === "PATCH" ? 200 : 204, body: c.method === "PATCH" ? "{}" : "" };
    });
    const { prisma, updates } = prismaFor(null);
    const svc = new DiscordRoleService(prisma as never, metrics as never);

    await expect(svc.reconcileMembership("m1")).resolves.toBe("SYNCED");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "PUT /channels/t1/thread-members/u1",
      "PATCH /channels/t1",
      "PUT /channels/t1/thread-members/u1",
    ]);
    expect(JSON.parse(calls[1].body!)).toEqual({ archived: false });
    expect(updates.at(-1)).toMatchObject({ status: "SYNCED", threadApplied: true });
  });

  it("replaces a deleted thread and adds the member to the new one", async () => {
    const calls = mockDiscord((c) => {
      if (c.path === "/channels/t1/thread-members/u1") return { status: 404, body: '{"message":"Unknown Channel","code":10003}' };
      if (c.path === "/channels/c1/threads") return { status: 201, body: '{"id":"t2"}' };
      return { status: 204 };
    });
    const { prisma, updates } = prismaFor(null);
    const svc = new DiscordRoleService(prisma as never, metrics as never);

    await expect(svc.reconcileMembership("m1")).resolves.toBe("SYNCED");
    // The stale id is cleared only if it is still the one we saw.
    expect(prisma.client.event.updateMany).toHaveBeenCalledWith({
      where: { id: "e1", discordThreadId: "t1" },
      data: { discordThreadId: null, threadRetryCount: 0 },
    });
    expect(prisma.client.event.update).toHaveBeenCalledWith({ where: { id: "e1" }, data: { discordThreadId: "t2" } });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toContain("PUT /channels/t2/thread-members/u1");
    // Everyone else is queued for the new thread.
    expect(prisma.client.eventDiscordMembership.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { eventId: "e1" } }),
    );
    expect(updates.at(-1)).toMatchObject({ status: "SYNCED", threadApplied: true });
  });

  it("marks a deleted event role for recreation and tries the member again later", async () => {
    mockDiscord((c) =>
      c.path.includes("/roles/") ? { status: 404, body: '{"message":"Unknown Role","code":10011}' } : { status: 204 },
    );
    const { prisma, updates } = prismaFor({ discordRoleId: "r1" });
    const svc = new DiscordRoleService(prisma as never, metrics as never);

    await expect(svc.reconcileMembership("m1")).resolves.toBe("PENDING");
    expect(prisma.client.eventRole.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId: "e1", roleType: "PLAYER", discordRoleId: "r1" },
        data: expect.objectContaining({ discordRoleId: null, retryCount: 0 }),
      }),
    );
    expect(updates.at(-1)?.nextAttemptAt).toBeInstanceOf(Date);
    // A vanished role is not counted as a failed attempt.
    expect(updates.at(-1)).not.toHaveProperty("attempts");
  });
});

describe("permission recovery (P06)", () => {
  it("requeues failed rows of live events after a few hours", async () => {
    const { prisma } = prismaFor(null);
    const svc = new DiscordRoleService(prisma as never, metrics as never);
    const now = new Date("2026-12-10T12:00:00Z");
    await svc.requeueFailedMemberships(now);
    const args = prisma.client.eventDiscordMembership.updateMany.mock.calls[0][0];
    expect(args.where.status).toBe("FAILED");
    expect(args.where.lastAttemptAt.lte.getTime()).toBe(now.getTime() - 6 * 60 * 60 * 1000);
    expect(args.where.event.endAt.gt).toEqual(now);
    expect(args.data).toEqual({ status: "PENDING", attempts: 0, nextAttemptAt: null });
  });
});

describe("join, cancel, rejoin (P06)", () => {
  it("records desired access as it changes, and nothing for someone who never had it", async () => {
    const { prisma } = prismaFor(null);
    const rsvp = prisma.client.rSVP.findUnique;
    const upsert = prisma.client.eventDiscordMembership.upsert;
    const findRow = prisma.client.eventDiscordMembership.findUnique;
    const svc = new DiscordRoleService(prisma as never, metrics as never);
    vi.spyOn(svc, "reconcileMembership").mockResolvedValue("SYNCED");

    // Never signed up: no row.
    rsvp.mockResolvedValueOnce(null);
    await svc.syncMembership("e1", "u1");
    expect(upsert).not.toHaveBeenCalled();

    // Join (waitlisted still gets the thread).
    rsvp.mockResolvedValueOnce({ status: "WAITLISTED" });
    await svc.syncMembership("e1", "u1");
    expect(upsert.mock.calls[0][0].create.desired).toBe(true);

    // Cancel.
    findRow.mockResolvedValueOnce({ id: "m1" });
    rsvp.mockResolvedValueOnce({ status: "CANCELLED" });
    await svc.syncMembership("e1", "u1");
    expect(upsert.mock.calls[1][0].update).toMatchObject({ desired: false, status: "PENDING" });

    // Rejoin.
    findRow.mockResolvedValueOnce({ id: "m1" });
    rsvp.mockResolvedValueOnce({ status: "GOING" });
    await svc.syncMembership("e1", "u1");
    expect(upsert.mock.calls[2][0].update).toMatchObject({ desired: true, status: "PENDING" });
  });
});

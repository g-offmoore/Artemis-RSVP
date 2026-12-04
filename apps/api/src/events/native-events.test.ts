import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NativeEventsService } from "./native-events.service.js";

// Q04: the Discord scheduled event follows the Artemis event, once.

const now = new Date("2026-12-10T15:00:00Z");
type Call = { method: string; path: string; body?: Record<string, unknown> };

function mockDiscord(responder: (c: Call) => { status: number; body?: string }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method: string; body?: string }) => {
      const call = {
        method: init.method,
        path: url.replace("https://discord.com/api/v10", ""),
        body: init.body ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      const { status, body = "" } = responder(call);
      return { ok: status >= 200 && status < 300, status, text: async () => body };
    }),
  );
  return calls;
}

function source(over: Record<string, unknown> = {}, mirror: Record<string, unknown> | null = null) {
  return {
    id: "e1",
    guildId: "g1",
    channelId: "c1",
    messageId: "m1",
    title: "Board game night",
    description: null,
    status: "SCHEDULED",
    startAt: new Date("2026-12-12T23:00:00Z"),
    endAt: new Date("2026-12-13T03:00:00Z"),
    nativeEventMirror: mirror && {
      remoteId: null,
      remoteStatus: null,
      syncedHash: null,
      attempts: 0,
      nextAttemptAt: null,
      ...mirror,
    },
    ...over,
  };
}

function setup() {
  const updates: Array<Record<string, unknown>> = [];
  const prisma = {
    client: {
      nativeEventMirror: {
        upsert: vi.fn().mockResolvedValue({}),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockImplementation((a: { data: Record<string, unknown> }) => {
          updates.push(a.data);
          return Promise.resolve({});
        }),
      },
    },
  };
  const metrics = { discordFailures: { inc: vi.fn() } };
  return { svc: new NativeEventsService(prisma as never, metrics as never), prisma, updates };
}

describe("Discord scheduled event mirror (Q04)", () => {
  beforeEach(() => {
    process.env.DISCORD_TOKEN = "t";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.DISCORD_TOKEN;
  });

  it("creates the Discord event once, then does nothing while nothing changes", async () => {
    const calls = mockDiscord((c) => (c.method === "GET" ? { status: 200, body: "[]" } : { status: 200, body: '{"id":"n1"}' }));
    const { svc, updates } = setup();
    await expect(svc.sync(source(), now)).resolves.toBe("SYNCED");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /guilds/g1/scheduled-events", "POST /guilds/g1/scheduled-events"]);
    const saved = updates.at(-1)!;
    expect(saved).toMatchObject({ remoteId: "n1", remoteStatus: "SCHEDULED", lastError: null });

    const again = source({}, { remoteId: "n1", remoteStatus: "SCHEDULED", syncedHash: saved.syncedHash });
    await expect(svc.sync(again, now)).resolves.toBe("UNCHANGED");
    expect(calls).toHaveLength(2);
  });

  it("adopts a Discord event it already made instead of making a second", async () => {
    const calls = mockDiscord((c) =>
      c.method === "GET"
        ? {
            status: 200,
            body: JSON.stringify([{ id: "n9", status: 1, entity_metadata: { location: "https://discord.com/channels/g1/c1/m1" } }]),
          }
        : { status: 200, body: "{}" },
    );
    const { svc, updates } = setup();
    await expect(svc.sync(source(), now)).resolves.toBe("SYNCED");
    expect(calls.map((c) => c.method)).toEqual(["GET", "PATCH"]);
    expect(updates.at(-1)).toMatchObject({ remoteId: "n9" });
  });

  it("follows a time change with an edit", async () => {
    const calls = mockDiscord(() => ({ status: 200, body: "{}" }));
    const { svc } = setup();
    const moved = source({ startAt: new Date("2026-12-14T23:00:00Z"), endAt: new Date("2026-12-15T03:00:00Z") }, {
      remoteId: "n1",
      remoteStatus: "SCHEDULED",
      syncedHash: "old",
    });
    await expect(svc.sync(moved, now)).resolves.toBe("SYNCED");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "PATCH", path: "/guilds/g1/scheduled-events/n1" });
    expect(calls[0].body!.scheduled_start_time).toBe("2026-12-14T23:00:00.000Z");
  });

  it("recreates the Discord event when someone deleted it", async () => {
    const calls = mockDiscord((c) =>
      c.method === "PATCH"
        ? { status: 404, body: '{"code":10070}' }
        : c.method === "GET"
          ? { status: 200, body: "[]" }
          : { status: 200, body: '{"id":"n2"}' },
    );
    const { svc, updates } = setup();
    await svc.sync(source({}, { remoteId: "n1", remoteStatus: "SCHEDULED", syncedHash: "old" }), now);
    expect(calls.map((c) => c.method)).toEqual(["PATCH", "GET", "POST"]);
    expect(updates.at(-1)).toMatchObject({ remoteId: "n2", remoteStatus: "SCHEDULED" });
  });

  it("cancels the Discord event when the Artemis event is cancelled", async () => {
    const calls = mockDiscord(() => ({ status: 200, body: "{}" }));
    const { svc, updates } = setup();
    await svc.sync(source({ status: "CANCELLED" }, { remoteId: "n1", remoteStatus: "SCHEDULED", syncedHash: "old" }), now);
    expect(calls).toEqual([{ method: "PATCH", path: "/guilds/g1/scheduled-events/n1", body: { status: 4 } }]);
    expect(updates.at(-1)).toMatchObject({ remoteStatus: "CANCELED" });
  });

  it("never creates a Discord event for a cancelled or draft event", async () => {
    const calls = mockDiscord(() => ({ status: 200, body: "{}" }));
    const { svc } = setup();
    await expect(svc.sync(source({ status: "CANCELLED" }), now)).resolves.toBe("WAITING");
    await expect(svc.sync(source({ status: "DRAFT" }), now)).resolves.toBe("WAITING");
    expect(calls).toHaveLength(0);
  });

  it("starts and ends the Discord event with the Artemis event", async () => {
    const calls = mockDiscord(() => ({ status: 200, body: "{}" }));
    const { svc, updates } = setup();
    const ended = new Date("2026-12-13T04:00:00Z");
    await svc.sync(source({}, { remoteId: "n1", remoteStatus: "SCHEDULED", syncedHash: "old" }), ended);
    expect(calls.map((c) => c.body)).toEqual([{ status: 2 }, { status: 3 }]);
    expect(updates.at(-1)).toMatchObject({ remoteStatus: "COMPLETED" });
  });

  it("explains a missing permission and backs off", async () => {
    mockDiscord(() => ({ status: 403, body: '{"message":"Missing Permissions","code":50013}' }));
    const { svc, updates } = setup();
    await expect(svc.sync(source(), now)).resolves.toBe("RETRY");
    expect(String(updates.at(-1)!.lastError)).toMatch(/Create Events/);
    expect((updates.at(-1)!.nextAttemptAt as Date).getTime()).toBeGreaterThan(now.getTime());
    expect(updates.at(-1)!.attempts).toBe(1);
  });

  it("does nothing when another runner holds the event", async () => {
    const calls = mockDiscord(() => ({ status: 200, body: "{}" }));
    const { svc, prisma } = setup();
    prisma.client.nativeEventMirror.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.sync(source(), now)).resolves.toBe("SKIPPED");
    expect(calls).toHaveLength(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WeeklyDigestService } from "./weekly-digest.service.js";

// P07: the digest edits one message, coalesces changes, and repairs itself.

const metrics = { discordFailures: { inc: vi.fn() } };
const now = new Date("2026-12-09T15:00:00Z");

type Call = { method: string; path: string };

function mockDiscord(responder: (c: Call) => { status: number; body?: string }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { method: string }) => {
      const call = { method: init.method, path: url.replace("https://discord.com/api/v10", "") };
      calls.push(call);
      const { status, body = "" } = responder(call);
      return { ok: status >= 200 && status < 300, status, text: async () => body };
    }),
  );
  return calls;
}

function setup(digest: Record<string, unknown>, events: unknown[] = []) {
  const updates: Array<Record<string, unknown>> = [];
  const row = {
    id: "d1",
    guildId: "g1",
    channelId: "c1",
    messageId: null,
    pinned: false,
    contentHash: null,
    lastEditedAt: null,
    lastCheckedAt: null,
    attempts: 0,
    ...digest,
  };
  const prisma = {
    client: {
      weeklyDigest: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row),
        update: vi.fn().mockImplementation((a: { data: Record<string, unknown> }) => {
          updates.push(a.data);
          return Promise.resolve({});
        }),
      },
      guildSettings: { findUnique: vi.fn().mockResolvedValue({ defaultTimezone: "America/New_York" }) },
      event: { findMany: vi.fn().mockResolvedValue(events) },
    },
  };
  return { svc: new WeeklyDigestService(prisma as never, metrics as never), prisma, updates };
}

const event = {
  id: "e1",
  guildId: "g1",
  channelId: "c1",
  messageId: "m-evt",
  title: "Board game night",
  gameSystem: "Board games",
  status: "SCHEDULED",
  startAt: new Date("2026-12-10T23:00:00Z"),
  endAt: new Date("2026-12-11T03:00:00Z"),
  eventType: { kind: "GAME_NIGHT", requiresTableAssignment: false, requiresAmbassadors: false },
  capacity: 10,
  tables: [],
  participants: [],
  rsvps: [],
};

async function hashOf(events: unknown[]) {
  // Render once to learn the hash the service would store.
  mockDiscord(() => ({ status: 200, body: '{"id":"m1"}' }));
  const { svc, updates } = setup({}, events);
  await svc.refresh("d1", { now });
  vi.unstubAllGlobals();
  return updates.at(-1)!.contentHash as string;
}

describe("weekly digest (P07)", () => {
  beforeEach(() => {
    process.env.DISCORD_TOKEN = "t";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.DISCORD_TOKEN;
  });

  it("posts and pins the first message, with no mentions", async () => {
    const calls = mockDiscord((c) => (c.method === "POST" ? { status: 200, body: '{"id":"m1"}' } : { status: 204 }));
    const { svc, updates } = setup({}, [event]);
    await expect(svc.refresh("d1", { now })).resolves.toBe("POSTED");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /channels/c1/messages", "PUT /channels/c1/pins/m1"]);
    const body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as { body: string }).body);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(updates.at(-1)).toMatchObject({ messageId: "m1", pinned: true, lastError: null, nextAttemptAt: null });
  });

  it("does not edit when nothing changed", async () => {
    const contentHash = await hashOf([event]);
    const calls = mockDiscord(() => ({ status: 200 }));
    const { svc } = setup({ messageId: "m1", pinned: true, contentHash, lastCheckedAt: new Date(now.getTime() - 60_000) }, [event]);
    await expect(svc.refresh("d1", { now })).resolves.toBe("UNCHANGED");
    expect(calls).toHaveLength(0);
  });

  it("coalesces a change made right after an edit", async () => {
    const calls = mockDiscord(() => ({ status: 200 }));
    const edited = new Date(now.getTime() - 30_000);
    const { svc, updates } = setup(
      { messageId: "m1", pinned: true, contentHash: "old", lastEditedAt: edited, lastCheckedAt: edited },
      [event],
    );
    await expect(svc.refresh("d1", { now })).resolves.toBe("DEBOUNCED");
    expect(calls).toHaveLength(0);
    expect((updates.at(-1)!.nextAttemptAt as Date).getTime()).toBe(edited.getTime() + 2 * 60_000);
  });

  it("edits the existing message when the content changed", async () => {
    const calls = mockDiscord(() => ({ status: 200, body: "{}" }));
    const long = new Date(now.getTime() - 10 * 60_000);
    const { svc } = setup({ messageId: "m1", pinned: true, contentHash: "old", lastEditedAt: long, lastCheckedAt: long }, [event]);
    await expect(svc.refresh("d1", { now })).resolves.toBe("EDITED");
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["PATCH /channels/c1/messages/m1"]);
  });

  it("reposts when the message was deleted", async () => {
    const calls = mockDiscord((c) =>
      c.method === "PATCH"
        ? { status: 404, body: '{"code":10008}' }
        : c.method === "POST"
          ? { status: 200, body: '{"id":"m2"}' }
          : { status: 204 },
    );
    const old = new Date(now.getTime() - 2 * 60 * 60_000);
    const { svc, updates } = setup({ messageId: "m1", pinned: true, contentHash: "x", lastEditedAt: old, lastCheckedAt: old });
    await expect(svc.refresh("d1", { now })).resolves.toBe("POSTED");
    expect(calls.map((c) => c.method)).toEqual(["PATCH", "POST", "PUT"]);
    expect(updates.at(-1)).toMatchObject({ messageId: "m2", pinned: true });
  });

  it("waits out a 429 and records it", async () => {
    mockDiscord(() => ({ status: 429, body: '{"message":"You are being rate limited.","retry_after":12.5}' }));
    const { svc, updates } = setup({});
    await expect(svc.refresh("d1", { now })).resolves.toBe("RETRY");
    expect((updates.at(-1)!.nextAttemptAt as Date).getTime()).toBe(now.getTime() + 12_500);
    expect(String(updates.at(-1)!.lastError)).toContain("429");
    expect(updates.at(-1)!.attempts).toBe(1);
  });

  it("keeps a posted digest when pinning is not allowed, and says so", async () => {
    mockDiscord((c) =>
      c.method === "POST" ? { status: 200, body: '{"id":"m1"}' } : { status: 403, body: '{"message":"Missing Permissions","code":50013}' },
    );
    const { svc, updates } = setup({});
    await expect(svc.refresh("d1", { now })).resolves.toBe("POSTED");
    expect(updates.at(-1)).toMatchObject({ messageId: "m1", pinned: false });
    expect(String(updates.at(-1)!.lastError)).toMatch(/couldn't pin/);
  });

  it("does nothing when another runner holds the digest", async () => {
    const calls = mockDiscord(() => ({ status: 200 }));
    const { svc, prisma } = setup({});
    prisma.client.weeklyDigest.updateMany.mockResolvedValue({ count: 0 });
    await expect(svc.refresh("d1", { now })).resolves.toBe("SKIPPED");
    expect(calls).toHaveLength(0);
  });
});

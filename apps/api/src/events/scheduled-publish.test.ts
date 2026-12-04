import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScheduledPublishService } from "./scheduled-publish.service.js";

// Q08: drafts publish once at their set time; stale schedules are dropped.

const now = new Date("2026-12-10T15:00:00Z");
const later = new Date("2026-12-12T23:00:00Z");

function setup(row: Record<string, unknown> | null) {
  const event = row && {
    id: "e1",
    guildId: "g1",
    status: "DRAFT",
    messageId: null,
    startAt: later,
    publishAt: new Date(now.getTime() - 1000),
    publishAttempts: 0,
    publishScheduledBy: "123456789",
    ...row,
  };
  const updates: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const prisma = {
    client: {
      event: {
        findUnique: vi.fn().mockResolvedValue(event),
        findMany: vi.fn().mockResolvedValue(event ? [{ id: "e1" }] : []),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        update: vi.fn().mockImplementation((a: { data: Record<string, unknown> }) => {
          updates.push(a.data);
          return Promise.resolve({});
        }),
      },
      auditLog: {
        create: vi.fn().mockImplementation((a: { data: Record<string, unknown> }) => {
          audits.push(a.data);
          return Promise.resolve({});
        }),
      },
    },
  };
  const events = { publishDraft: vi.fn().mockResolvedValue(true) };
  const posts = { publishEventPost: vi.fn().mockResolvedValue({ channelId: "c1", messageId: "m1" }) };
  const metrics = { discordFailures: { inc: vi.fn() } };
  const svc = new ScheduledPublishService(prisma as never, metrics as never, events as never, posts as never);
  return { svc, prisma, events, posts, updates, audits };
}

describe("scheduled publish (Q08)", () => {
  beforeEach(() => {
    process.env.DISCORD_TOKEN = "t";
  });
  afterEach(() => {
    delete process.env.DISCORD_TOKEN;
  });

  it("publishes a due draft once and clears the schedule", async () => {
    const { svc, events, posts, updates, audits } = setup({});
    await expect(svc.tick(now)).resolves.toEqual({ published: 1, failed: 0 });
    expect(events.publishDraft).toHaveBeenCalledWith("e1", "123456789");
    expect(posts.publishEventPost).toHaveBeenCalledTimes(1);
    expect(updates.at(-1)).toMatchObject({ publishAt: null, publishLastError: null });
    expect(audits.at(-1)).toMatchObject({ action: "event.published_on_schedule" });
  });

  it("never publishes a cancelled event", async () => {
    const { svc, events, posts, updates } = setup({ status: "CANCELLED" });
    await expect(svc.publishDue("e1", now)).resolves.toBe("DROPPED");
    expect(events.publishDraft).not.toHaveBeenCalled();
    expect(posts.publishEventPost).not.toHaveBeenCalled();
    expect(updates.at(-1)).toMatchObject({ publishAt: null });
  });

  it("drops the schedule when the event was already published by hand", async () => {
    const { svc, posts } = setup({ status: "SCHEDULED", messageId: "m1" });
    await expect(svc.publishDue("e1", now)).resolves.toBe("DROPPED");
    expect(posts.publishEventPost).not.toHaveBeenCalled();
  });

  it("does not publish an event that already started, and says why", async () => {
    const { svc, posts, updates } = setup({ startAt: new Date(now.getTime() - 60_000) });
    await expect(svc.publishDue("e1", now)).resolves.toBe("DROPPED");
    expect(posts.publishEventPost).not.toHaveBeenCalled();
    expect(String(updates.at(-1)!.publishLastError)).toMatch(/already started/);
  });

  it("retries the post without moving the draft twice", async () => {
    // A previous try made the event live but the post failed.
    const { svc, events, posts } = setup({ status: "SCHEDULED", publishAttempts: 1 });
    events.publishDraft.mockResolvedValue(false);
    await expect(svc.publishDue("e1", now)).resolves.toBe("PUBLISHED");
    expect(posts.publishEventPost).toHaveBeenCalledTimes(1);
  });

  it("backs off after a failure and keeps the error", async () => {
    const { svc, posts, updates } = setup({});
    posts.publishEventPost.mockRejectedValue(new Error("Missing Access"));
    await expect(svc.publishDue("e1", now)).resolves.toBe("RETRY");
    const last = updates.at(-1)!;
    expect(last.publishAttempts).toBe(1);
    expect((last.publishAt as Date).getTime()).toBeGreaterThan(now.getTime());
    expect(String(last.publishLastError)).toContain("Missing Access");
  });

  it("gives up after five tries", async () => {
    const { svc, posts, updates } = setup({ publishAttempts: 4 });
    posts.publishEventPost.mockRejectedValue(new Error("Missing Access"));
    await expect(svc.publishDue("e1", now)).resolves.toBe("GAVE_UP");
    expect(updates.at(-1)).toMatchObject({ publishAt: null, publishAttempts: 5 });
    expect(String(updates.at(-1)!.publishLastError)).toMatch(/Gave up after 5 tries/);
  });

  it("only schedules drafts, in the future, before the start", async () => {
    const { svc } = setup({});
    const actorDiscordId = "123456789";
    await expect(svc.schedule("e1", { publishAt: new Date(now.getTime() - 3_600_000), actorDiscordId }, now)).rejects.toThrow(/future/);
    await expect(svc.schedule("e1", { publishAt: later, actorDiscordId }, now)).rejects.toThrow(/before the event starts/);
    await expect(
      svc.schedule("e1", { publishAt: new Date(now.getTime() + 3_600_000), actorDiscordId }, now),
    ).resolves.toBeTruthy();

    const live = setup({ status: "SCHEDULED" });
    await expect(
      live.svc.schedule("e1", { publishAt: new Date(now.getTime() + 3_600_000), actorDiscordId }, now),
    ).rejects.toThrow(/Only a draft/);
  });
});

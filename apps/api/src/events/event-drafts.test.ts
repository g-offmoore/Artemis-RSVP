import { describe, expect, it, vi } from "vitest";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  NotFoundException,
} from "@nestjs/common";
import { EventDraftsService } from "./event-drafts.service.js";
import { EventDraftsController } from "./event-drafts.controller.js";

const future = new Date(Date.now() + 2 * 24 * 60 * 60_000);
const payload = {
  guildId: "g1",
  channelId: "c1",
  title: "Friday D&D",
  gameSystem: "D&D",
  startAt: future.toISOString(),
  endAt: new Date(future.getTime() + 4 * 3600_000).toISOString(),
  createdByDiscordId: "111111",
};

function draftRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "d1",
    guildId: "g1",
    actorDiscordId: "111111",
    payload,
    expiresAt: new Date(Date.now() + 10 * 60_000),
    consumedAt: null,
    eventId: null,
    ...overrides,
  };
}

function makeService(row: Record<string, unknown> | null, opts: { claim?: number; createFails?: boolean } = {}) {
  const update = vi.fn().mockResolvedValue({});
  const prisma = {
    client: {
      eventDraft: {
        findUnique: vi.fn().mockResolvedValue(row),
        updateMany: vi.fn().mockResolvedValue({ count: opts.claim ?? 1 }),
        update,
        create: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => Promise.resolve(data)),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    },
  };
  const events = {
    create: opts.createFails
      ? vi.fn().mockRejectedValue(new Error("db down"))
      : vi.fn().mockResolvedValue({ id: "evt-1" }),
  };
  return { svc: new EventDraftsService(prisma as never, events as never), prisma, events, update };
}

describe("EventDraftsService (P03)", () => {
  it("stores a preview with a random, expiring id and creates nothing", async () => {
    const { svc, events } = makeService(null);
    const draft = await svc.create({ actorDiscordId: "111111", event: payload }, "g1");
    expect(draft.id).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(draft.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(events.create).not.toHaveBeenCalled();
  });

  it("refuses a preview for another server or another person", async () => {
    const { svc } = makeService(null);
    await expect(svc.create({ actorDiscordId: "111111", event: payload }, "other-guild")).rejects.toThrow(
      ForbiddenException,
    );
    await expect(svc.create({ actorDiscordId: "222222", event: payload }, "g1")).rejects.toThrow(ForbiddenException);
  });

  it("refuses a preview whose start has passed", async () => {
    const { svc } = makeService(null);
    const past = { ...payload, startAt: new Date(Date.now() - 60_000).toISOString() };
    await expect(svc.create({ actorDiscordId: "111111", event: past }, "g1")).rejects.toThrow(BadRequestException);
  });

  it("confirm creates the event once and records it", async () => {
    const { svc, events, update } = makeService(draftRow());
    await expect(svc.confirm("d1", "111111")).resolves.toEqual({ eventId: "evt-1", alreadyConfirmed: false });
    expect(events.create).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({ where: { id: "d1" }, data: { eventId: "evt-1" } });
  });

  it("a repeated confirm returns the same event instead of creating another (replay)", async () => {
    const { svc, events } = makeService(draftRow({ consumedAt: new Date(), eventId: "evt-1" }));
    await expect(svc.confirm("d1", "111111")).resolves.toEqual({ eventId: "evt-1", alreadyConfirmed: true });
    expect(events.create).not.toHaveBeenCalled();
  });

  it("only one of two simultaneous confirms creates the event", async () => {
    const { svc, events } = makeService(draftRow(), { claim: 0 });
    await expect(svc.confirm("d1", "111111")).rejects.toThrow(ConflictException);
    expect(events.create).not.toHaveBeenCalled();
  });

  it("someone else cannot confirm", async () => {
    const { svc, events } = makeService(draftRow());
    await expect(svc.confirm("d1", "999999")).rejects.toThrow(ForbiddenException);
    expect(events.create).not.toHaveBeenCalled();
  });

  it("an expired preview cannot be confirmed", async () => {
    const { svc, events } = makeService(draftRow({ expiresAt: new Date(Date.now() - 1000) }));
    await expect(svc.confirm("d1", "111111")).rejects.toThrow(GoneException);
    expect(events.create).not.toHaveBeenCalled();
  });

  it("re-checks the start time at confirm", async () => {
    const stale = { ...payload, startAt: new Date(Date.now() - 60_000).toISOString() };
    const { svc, events } = makeService(draftRow({ payload: stale }));
    await expect(svc.confirm("d1", "111111")).rejects.toThrow(BadRequestException);
    expect(events.create).not.toHaveBeenCalled();
  });

  it("releases the claim when creating fails, so the creator can retry", async () => {
    const { svc, update } = makeService(draftRow(), { createFails: true });
    await expect(svc.confirm("d1", "111111")).rejects.toThrow("db down");
    expect(update).toHaveBeenCalledWith({ where: { id: "d1" }, data: { consumedAt: null } });
  });

  it("a missing preview is reported plainly", async () => {
    const { svc } = makeService(null);
    await expect(svc.confirm("nope", "111111")).rejects.toThrow(NotFoundException);
  });
});

describe("EventDraftsController (P03)", () => {
  it("requires the actor header to confirm", () => {
    const controller = new EventDraftsController({ confirm: vi.fn() } as never);
    expect(() => controller.confirm("d1", undefined)).toThrow(BadRequestException);
  });
});

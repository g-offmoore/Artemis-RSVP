import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attendeeReminderDeliveryKey,
  attendeeReminderFanoutKey,
  buildSignupView,
  rsvpConfirmationDeliveryKey,
} from "@artemis/domain";
import { MessageJobWorkerService } from "./message-job-worker.service.js";
import { MessageJobsService, SkipDeliveryError } from "./message-jobs.service.js";
import { EventsService } from "./events.service.js";

const startAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
const fanoutKey = attendeeReminderFanoutKey("e1", 1440, startAt);

type Rsvp = {
  primaryDiscordUserId: string;
  remindersMuted: boolean;
  participants: Array<{ participantType: string; discordUserId: string | null; displayName: string }>;
};

function playerView() {
  return buildSignupView({
    now: new Date(),
    event: { id: "e1", status: "SCHEDULED", gameSystem: "D&D", startAt, allowsGuests: true },
    rsvp: { status: "GOING", signupRole: "PLAYER", selectedCategory: "NORMAL" },
    primary: { backupDmStatus: null },
    guests: [],
    hostedTable: null,
    assignment: null,
  });
}

function makeWorker(opts: {
  rsvps?: Rsvp[];
  tables?: Array<{ title: string; ambassadorProfile: { discordUserId: string } | null }>;
  dmsEnabled?: boolean;
  optionalDms?: boolean;
  eventStartAt?: Date;
}) {
  const createMany = vi.fn().mockResolvedValue({ count: 0 });
  const prisma = {
    client: {
      event: {
        findUnique: vi.fn().mockResolvedValue({
          id: "e1",
          guildId: "g1",
          title: "Friday D&D",
          status: "SCHEDULED",
          startAt: opts.eventStartAt ?? startAt,
          attendeeReminderText: "Bring dice",
        }),
      },
      guildSettings: { findUnique: vi.fn().mockResolvedValue({ attendeeDmsEnabled: opts.dmsEnabled ?? true }) },
      memberNotificationPreference: {
        findUnique: vi.fn().mockResolvedValue(opts.optionalDms === undefined ? null : { optionalDms: opts.optionalDms }),
      },
      rSVP: { findMany: vi.fn().mockResolvedValue(opts.rsvps ?? []) },
      eventTable: { findMany: vi.fn().mockResolvedValue(opts.tables ?? []) },
      eventMessageJob: { createMany },
    },
  };
  const events = { mySignupView: vi.fn().mockResolvedValue(playerView()) };
  const worker = new MessageJobWorkerService(
    {} as never,
    {} as never,
    prisma as never,
    events as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { worker, createMany };
}

const ana: Rsvp = {
  primaryDiscordUserId: "111",
  remindersMuted: false,
  participants: [
    { participantType: "PRIMARY", discordUserId: "111", displayName: "Ana" },
    { participantType: "GUEST", discordUserId: "222", displayName: "Ben" },
    { participantType: "GUEST", discordUserId: null, displayName: "Name-only Cy" },
  ],
};

describe("attendee reminder fan-out (P02)", () => {
  it("queues one reminder per Discord user, including Discord guests and hosts", async () => {
    const { worker, createMany } = makeWorker({
      // Ben is also signed up himself: he must get exactly one reminder.
      rsvps: [ana, { primaryDiscordUserId: "222", remindersMuted: false, participants: [] }],
      tables: [{ title: "Dragon Table", ambassadorProfile: { discordUserId: "333" } }],
    });
    await (worker as any).dispatchJob(
      { id: "j", eventId: "e1", messageType: "ATTENDEE_REMINDER_FANOUT", targetId: "1440", deliveryKey: fanoutKey },
      "token",
    );
    const keys = createMany.mock.calls[0][0].data.map((d: { deliveryKey: string }) => d.deliveryKey);
    expect(keys.sort()).toEqual(
      ["111", "222", "333"].map((id) => attendeeReminderDeliveryKey(fanoutKey, id)).sort(),
    );
    expect(createMany.mock.calls[0][0].skipDuplicates).toBe(true);
  });

  it("skips players who muted this event", async () => {
    const { worker, createMany } = makeWorker({ rsvps: [{ ...ana, remindersMuted: true }] });
    await (worker as any).dispatchJob(
      { id: "j", eventId: "e1", messageType: "ATTENDEE_REMINDER_FANOUT", targetId: "1440", deliveryKey: fanoutKey },
      "token",
    );
    const ids = createMany.mock.calls[0][0].data.map((d: { targetId: string }) => d.targetId);
    expect(ids).toEqual(["222"]);
  });

  it("does nothing after a reschedule changed the start time", async () => {
    const { worker } = makeWorker({ rsvps: [ana], eventStartAt: new Date(startAt.getTime() + 3600_000) });
    await expect(
      (worker as any).dispatchJob(
        { id: "j", eventId: "e1", messageType: "ATTENDEE_REMINDER_FANOUT", targetId: "1440", deliveryKey: fanoutKey },
        "token",
      ),
    ).rejects.toThrow(SkipDeliveryError);
  });

  it("does nothing when the server has attendee DMs off", async () => {
    const { worker } = makeWorker({ rsvps: [ana], dmsEnabled: false });
    await expect(
      (worker as any).dispatchJob(
        { id: "j", eventId: "e1", messageType: "ATTENDEE_REMINDER_FANOUT", targetId: "1440", deliveryKey: fanoutKey },
        "token",
      ),
    ).rejects.toThrow(/off for this server/);
  });
});

describe("attendee reminder send rechecks (P02)", () => {
  const fetchMock = vi.fn();
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  const job = (userId: string) => ({
    id: "j",
    eventId: "e1",
    messageType: "ATTENDEE_REMINDER",
    targetId: userId,
    deliveryKey: attendeeReminderDeliveryKey(fanoutKey, userId),
  });

  it("sends the player's reminder without pings", async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ id: "dm" }) })
      .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ id: "msg-1" }) });
    vi.stubGlobal("fetch", fetchMock);
    const { worker } = makeWorker({ rsvps: [ana] });

    const result = await (worker as any).dispatchJob(job("111"), "token");
    expect(result).toEqual({ remoteMessageId: "msg-1" });
    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.content).toContain("Reminder: you're signed up for **Friday D&D**");
    expect(body.content).toContain("Bring dice");
  });

  it("a cancelled player is skipped (cancellation wins)", async () => {
    const { worker } = makeWorker({ rsvps: [] });
    await expect((worker as any).dispatchJob(job("111"), "token")).rejects.toThrow(/no longer participating/);
  });

  it("a player who turned DMs off is skipped (unsubscribe wins)", async () => {
    const { worker } = makeWorker({ rsvps: [ana], optionalDms: false });
    await expect((worker as any).dispatchJob(job("111"), "token")).rejects.toThrow(/turned off/);
  });

  it("a muted player is skipped even if the reminder was already queued", async () => {
    const { worker } = makeWorker({ rsvps: [{ ...ana, remindersMuted: true }] });
    await expect((worker as any).dispatchJob(job("111"), "token")).rejects.toThrow(SkipDeliveryError);
  });
});

describe("MessageJobsService reminder planning (P02)", () => {
  it("plans only future offsets, for servers with attendee DMs on", async () => {
    const soon = new Date(Date.now() + 3 * 60 * 60_000);
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      client: {
        guildSettings: { findMany: vi.fn().mockResolvedValue([{ guildId: "g1" }]) },
        event: {
          findMany: vi.fn().mockResolvedValue([
            { id: "e1", startAt: soon, attendeeReminderOffsetsMinutes: [1440, 120] },
          ]),
        },
        eventMessageJob: { createMany },
      },
    };
    await new MessageJobsService(prisma as never).ensureAttendeeReminderFanouts();
    const data = createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      messageType: "ATTENDEE_REMINDER_FANOUT",
      deliveryKey: attendeeReminderFanoutKey("e1", 120, soon),
    });
  });

  it("does not query events when no server has attendee DMs on", async () => {
    const findMany = vi.fn();
    const prisma = {
      client: { guildSettings: { findMany: vi.fn().mockResolvedValue([]) }, event: { findMany } },
    };
    await expect(new MessageJobsService(prisma as never).ensureAttendeeReminderFanouts()).resolves.toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("cancels pending reminders planned for an old start time or removed offset", async () => {
    const oldStart = new Date(startAt.getTime() - 3600_000);
    const oldFanout = attendeeReminderFanoutKey("e1", 1440, oldStart);
    const keep = attendeeReminderFanoutKey("e1", 1440, startAt);
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const prisma = {
      client: {
        eventMessageJob: {
          findMany: vi.fn().mockResolvedValue([
            { id: "a", deliveryKey: oldFanout, messageType: "ATTENDEE_REMINDER_FANOUT" },
            { id: "b", deliveryKey: attendeeReminderDeliveryKey(oldFanout, "111"), messageType: "ATTENDEE_REMINDER" },
            { id: "c", deliveryKey: keep, messageType: "ATTENDEE_REMINDER_FANOUT" },
            { id: "d", deliveryKey: attendeeReminderFanoutKey("e1", 120, startAt), messageType: "ATTENDEE_REMINDER_FANOUT" },
          ]),
          updateMany,
        },
      },
    };
    await new MessageJobsService(prisma as never).replanAttendeeReminders("e1", startAt, [1440]);
    expect(updateMany.mock.calls[0][0].where.id.in).toEqual(["a", "b", "d"]);
  });
});

describe("signup confirmation (P02)", () => {
  function rsvpService(existing: Record<string, unknown> | null, dmsEnabled: boolean) {
    const jobCreateMany = vi.fn();
    const tx = {
      rSVP: {
        findUnique: vi.fn().mockResolvedValueOnce(existing).mockResolvedValue({ id: "r1", participants: [] }),
        upsert: vi.fn().mockResolvedValue({ id: "r1", signupVersion: 3 }),
      },
      playerProfile: { upsert: vi.fn().mockResolvedValue({ id: "pp1" }) },
      eventParticipant: { upsert: vi.fn().mockResolvedValue({ id: "p1" }) },
      auditLog: { create: vi.fn() },
      eventMessageJob: { createMany: jobCreateMany },
    };
    const svc = new EventsService(
      {
        client: {
          event: {
            findUnique: vi.fn().mockResolvedValue({
              id: "e1",
              guildId: "g1",
              status: "SCHEDULED",
              gameSystem: "D&D",
              signupOpensAt: null,
              signupClosesAt: null,
              eventType: {},
              eligibilityRules: [],
            }),
          },
          guildSettings: { findUnique: vi.fn().mockResolvedValue({ attendeeDmsEnabled: dmsEnabled }) },
          $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
        },
      } as never,
      { inc: vi.fn() } as never,
      { sendOpsAlert: vi.fn() } as never,
      {} as never,
      { syncMembership: vi.fn() } as never,
    );
    return { svc, jobCreateMany };
  }
  const body = { discordUserId: "111", displayName: "Ana", selectedCategory: "NORMAL", source: "discord" };

  it("queues a confirmation in the signup transaction for a new or re-joined signup", async () => {
    const { svc, jobCreateMany } = rsvpService({ status: "CANCELLED", signupRole: "PLAYER" }, true);
    await svc.rsvp("e1", body);
    expect(jobCreateMany.mock.calls[0][0].data[0]).toMatchObject({
      messageType: "RSVP_CONFIRMATION",
      deliveryKey: rsvpConfirmationDeliveryKey("e1", "111", 3),
    });
  });

  it("does not re-confirm a signup that is already active", async () => {
    const { svc, jobCreateMany } = rsvpService({ status: "GOING", signupRole: "PLAYER" }, true);
    await svc.rsvp("e1", body);
    expect(jobCreateMany).not.toHaveBeenCalled();
  });

  it("queues nothing while the server has attendee DMs off", async () => {
    const { svc, jobCreateMany } = rsvpService(null, false);
    await svc.rsvp("e1", body);
    expect(jobCreateMany).not.toHaveBeenCalled();
  });
});

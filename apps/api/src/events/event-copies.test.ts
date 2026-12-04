import { ConflictException, BadRequestException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { EventCopiesService } from "./event-copies.service.js";
import { EventsService } from "./events.service.js";

const startAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
const endAt = new Date(startAt.getTime() + 4 * 60 * 60 * 1000);

// A source event with everything a copy must NOT carry filled in.
const sourceEvent = {
  id: "src",
  guildId: "g1",
  channelId: "123456789012345678",
  messageId: "999",
  discordThreadId: "888",
  seriesId: "series-1",
  occurrenceKey: "2026-12-12",
  status: "LOCKED",
  title: "Board game night",
  description: "Bring snacks",
  imageUrl: null,
  gameSystem: "Board games",
  capacity: 12,
  startAt,
  endAt,
  shortageAlertHoursBefore: 24,
  assignmentLockOffsetMinutes: 90,
  attendeeReminderOffsetsMinutes: [1440, 120],
  attendeeReminderText: "Doors at 6",
  createdByDiscordId: "11111",
  eventType: {
    id: "et-1",
    key: "evt-abc",
    guildId: "g1",
    name: "Game night",
    kind: "GAME_NIGHT",
    attendeeLabel: null,
    hostLabel: "Teacher",
    groupLabel: null,
    requiresRsvp: true,
    allowsGuests: true,
    maxGuestsPerRsvp: 2,
    requiresAmbassadors: false,
    requiresTableAssignment: false,
    usesPlayerCategories: false,
    createsTemporaryRoles: true,
    requiresAttendanceConfirmation: true,
    sendsFeedbackPrompts: false,
    usesWaitlist: true,
    allowsNameOnlyWalkIns: true,
    defaultGameSystem: "Board games",
  },
  eligibilityRules: [
    {
      id: "rule-1",
      eventId: "src",
      signupRole: "PLAYER",
      allowedDiscordRoleIds: ["role-a"],
      requiredDiscordRoleIds: [],
      deniedDiscordRoleIds: ["role-b"],
      requiresApproval: false,
    },
  ],
};

function setup(opts: { prior?: { action: string; resultId: string | null; createdAt?: Date } } = {}) {
  const copyRequests = {
    create: vi.fn(async () => {
      if (opts.prior) throw Object.assign(new Error("dup"), { code: "P2002" });
      return {};
    }),
    findUnique: vi.fn(async () => (opts.prior ? { createdAt: new Date(), ...opts.prior } : null)),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  };
  const templates = {
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "tpl-1", ...data })),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(async () => ({ id: "tpl-1", name: "Saved" })),
  };
  const prisma = {
    client: {
      event: {
        findUnique: vi.fn(async () => sourceEvent),
        findUniqueOrThrow: vi.fn(async () => ({ id: "new-1" })),
      },
      eventTemplate: templates,
      eventCopyRequest: copyRequests,
    },
  };
  const events = { create: vi.fn(async () => ({ id: "new-1" })) };
  const service = new EventCopiesService(prisma as never, events as never);
  return { service, events, copyRequests, templates };
}

const actor = "22222";

describe("duplicate (P05)", () => {
  it("creates a draft that copies settings and leaves people, Discord ids and the series behind", async () => {
    const { service, events } = setup();
    await service.duplicate("src", { requestId: "req-00001", actorDiscordId: actor, startAt: startAt.toISOString() });

    const [input, options] = events.create.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, any>];
    expect(options.draft).toBe(true);
    expect(input).toMatchObject({
      guildId: "g1",
      channelId: sourceEvent.channelId,
      title: "Board game night",
      description: "Bring snacks",
      gameSystem: "Board games",
      capacity: 12,
      attendeeReminderOffsetsMinutes: [1440, 120],
      attendeeReminderText: "Doors at 6",
      createdByDiscordId: actor,
    });
    // Same length as the source when no end is given.
    expect((input.endAt as Date).getTime() - startAt.getTime()).toBe(4 * 60 * 60 * 1000);
    // Not carried: series, post, thread, status, the source's creator.
    for (const key of ["seriesId", "occurrenceKey", "messageId", "discordThreadId", "status"]) {
      expect(input).not.toHaveProperty(key);
    }
    // Signup settings are a plain copy, without the source row's id or key.
    expect(input.eventType).toMatchObject({ kind: "GAME_NIGHT", hostLabel: "Teacher", maxGuestsPerRsvp: 2 });
    expect(input.eventType).not.toHaveProperty("id");
    expect(input.eventType).not.toHaveProperty("key");
    expect(options.copy.assignmentLockOffsetMinutes).toBe(90);
    expect(options.copy.eligibilityRules).toEqual([
      {
        signupRole: "PLAYER",
        allowedDiscordRoleIds: ["role-a"],
        requiredDiscordRoleIds: [],
        deniedDiscordRoleIds: ["role-b"],
        requiresApproval: false,
      },
    ]);
    expect(options.copy.source).toEqual({ eventId: "src" });
  });

  it("does not share arrays with the source, so editing the copy cannot change it", async () => {
    const { service, events } = setup();
    await service.duplicate("src", { requestId: "req-00002", actorDiscordId: actor, startAt: startAt.toISOString() });
    const options = (events.create.mock.calls[0] as unknown as [unknown, Record<string, any>])[1];
    options.copy.eligibilityRules[0].allowedDiscordRoleIds.push("role-z");
    expect(sourceEvent.eligibilityRules[0].allowedDiscordRoleIds).toEqual(["role-a"]);
  });

  it("a retried request returns the first copy instead of making another", async () => {
    const { service, events } = setup({ prior: { action: "duplicate", resultId: "new-1" } });
    await service.duplicate("src", { requestId: "req-00003", actorDiscordId: actor, startAt: startAt.toISOString() });
    expect(events.create).not.toHaveBeenCalled();
  });

  it("refuses a request key used for a different action", async () => {
    const { service } = setup({ prior: { action: "save-template", resultId: "tpl-1" } });
    await expect(
      service.duplicate("src", { requestId: "req-00004", actorDiscordId: actor, startAt: startAt.toISOString() }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("releases the key when the copy fails, so it can be retried", async () => {
    const { service, events, copyRequests } = setup();
    events.create.mockRejectedValueOnce(new Error("boom"));
    await expect(
      service.duplicate("src", { requestId: "req-00005", actorDiscordId: actor, startAt: startAt.toISOString() }),
    ).rejects.toThrow("boom");
    expect(copyRequests.delete).toHaveBeenCalled();
  });

  it("requires a request key", async () => {
    const { service } = setup();
    await expect(service.duplicate("src", { actorDiscordId: actor, startAt: startAt.toISOString() })).rejects.toThrow();
  });
});

describe("templates (P05)", () => {
  it("saves configuration only", async () => {
    const { service, templates } = setup();
    await service.saveTemplate("src", { requestId: "req-00006", actorDiscordId: actor, name: "Game night" });
    const data = (templates.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data).toMatchObject({ guildId: "g1", name: "Game night", durationMinutes: 240, capacity: 12 });
    for (const key of ["messageId", "discordThreadId", "seriesId", "status", "startAt"]) {
      expect(data).not.toHaveProperty(key);
    }
  });

  it("reports a duplicate name plainly", async () => {
    const { service, templates } = setup();
    templates.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
    await expect(
      service.saveTemplate("src", { requestId: "req-00007", actorDiscordId: actor, name: "Game night" }),
    ).rejects.toThrow("A template with that name already exists.");
  });

  it("makes a draft event from a template, using its length", async () => {
    const { service, templates, events } = setup();
    templates.findUnique.mockResolvedValue({
      id: "tpl-1",
      guildId: "g1",
      title: "Board game night",
      description: null,
      imageUrl: null,
      gameSystem: "Board games",
      channelId: "123456789012345678",
      durationMinutes: 180,
      capacity: 10,
      shortageAlertHoursBefore: null,
      assignmentLockOffsetMinutes: null,
      attendeeReminderOffsetsMinutes: [1440],
      attendeeReminderText: null,
      eventType: { kind: "GAME_NIGHT" },
      eligibilityRules: [],
    });
    await service.createFromTemplate("tpl-1", { requestId: "req-00008", actorDiscordId: actor, startAt: startAt.toISOString() });
    const [input, options] = events.create.mock.calls[0] as unknown as [Record<string, any>, Record<string, any>];
    expect(options.draft).toBe(true);
    expect(input.endAt.getTime() - startAt.getTime()).toBe(180 * 60_000);
    // Switches the template left out come from its kind.
    expect(input.eventType).toMatchObject({ kind: "GAME_NIGHT", requiresTableAssignment: false });
  });

  it("asks for a channel when the template has none", async () => {
    const { service, templates } = setup();
    templates.findUnique.mockResolvedValue({ id: "tpl-1", guildId: "g1", channelId: null, eventType: {}, eligibilityRules: [] });
    await expect(
      service.createFromTemplate("tpl-1", { requestId: "req-00009", actorDiscordId: actor, startAt: startAt.toISOString() }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe("drafts (P05)", () => {
  function eventsService(status: string, moved = 1) {
    const created = {
      id: "e1",
      guildId: "g1",
      channelId: "c1",
      title: "T",
      status,
      startAt,
      endAt,
      createdByDiscordId: actor,
      shortageAlertHoursBefore: null,
      assignmentLockOffsetMinutes: null,
      eventType: { createsTemporaryRoles: true },
    };
    const tx = {
      eventType: { create: vi.fn(async () => ({ id: "et" })) },
      event: { create: vi.fn(async () => created) },
    };
    const messageJobs = { scheduleEventMessages: vi.fn(async () => undefined) };
    const discordRole = {
      ensureEventRole: vi.fn(async () => ({ ok: true })),
      ensureEventThread: vi.fn(async () => ({ ok: true })),
    };
    const prisma = {
      client: {
        $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
        event: {
          updateMany: vi.fn(async () => ({ count: moved })),
          findUniqueOrThrow: vi.fn(async () => created),
        },
        auditLog: { create: vi.fn() },
      },
    };
    const svc = new EventsService(
      prisma as never,
      { inc: vi.fn() } as never,
      { sendOpsAlert: vi.fn() } as never,
      messageJobs as never,
      discordRole as never,
    );
    return { svc, tx, messageJobs, discordRole, prisma };
  }
  const body = {
    guildId: "g1",
    channelId: "c1",
    title: "T",
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    createdByDiscordId: actor,
  };

  it("a draft gets no jobs, role or thread", async () => {
    const { svc, tx, messageJobs, discordRole } = eventsService("DRAFT");
    await svc.create(body, { draft: true });
    expect((tx.event.create.mock.calls[0] as unknown as [{ data: { status: string } }])[0].data.status).toBe("DRAFT");
    expect(messageJobs.scheduleEventMessages).not.toHaveBeenCalled();
    expect(discordRole.ensureEventRole).not.toHaveBeenCalled();
    expect(discordRole.ensureEventThread).not.toHaveBeenCalled();
  });

  it("a normal create still sets everything up", async () => {
    const { svc, messageJobs, discordRole } = eventsService("SCHEDULED");
    await svc.create(body);
    expect(messageJobs.scheduleEventMessages).toHaveBeenCalledTimes(1);
    expect(discordRole.ensureEventThread).toHaveBeenCalledTimes(1);
  });

  it("publishing a draft sets it up once", async () => {
    const { svc, messageJobs, discordRole } = eventsService("SCHEDULED");
    await expect(svc.publishDraft("e1", actor)).resolves.toBe(true);
    expect(messageJobs.scheduleEventMessages).toHaveBeenCalledTimes(1);
    expect(discordRole.ensureEventRole).toHaveBeenCalledTimes(1);
  });

  it("publishing an event that is not a draft does nothing extra", async () => {
    const { svc, messageJobs } = eventsService("SCHEDULED", 0);
    await expect(svc.publishDraft("e1", actor)).resolves.toBe(false);
    expect(messageJobs.scheduleEventMessages).not.toHaveBeenCalled();
  });
});

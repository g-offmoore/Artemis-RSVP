import { describe, expect, it, vi } from "vitest";
import { MANAGE_IDS } from "@artemis/domain";
import { createManageEvent, type ManageDeps } from "./manage-event.js";
import { PendingEdits } from "./pending-edits.js";
import { STAFF_ONLY_MESSAGE } from "./staff-access.js";

const EVENT = {
  id: "ev1",
  guildId: "g1",
  channelId: "c1",
  messageId: "m1",
  title: "Friday D&D",
  description: null,
  imageUrl: null,
  gameSystem: "D&D",
  status: "SCHEDULED",
  startAt: "2026-12-12T00:00:00.000Z",
  endAt: "2026-12-12T04:00:00.000Z",
  seriesId: null as string | null,
  tables: [
    { id: "t1", title: "Dragon Table", status: "OPEN", softCap: 5, hardCap: 6, ambassadorProfile: { displayName: "Sam" } },
  ],
  eligibilityRules: [],
};

function makeDeps(opts: { staff?: boolean; event?: Partial<typeof EVENT> } = {}) {
  const api = {
    getEvent: vi.fn().mockResolvedValue({ ...EVENT, ...opts.event }),
    getEvents: vi.fn().mockResolvedValue([{ id: "ev1", title: "Friday D&D", startAt: EVENT.startAt, messageId: "m1" }]),
    updateEvent: vi.fn().mockResolvedValue({}),
    updateTable: vi.fn().mockResolvedValue({}),
    createTable: vi.fn().mockResolvedValue({ title: "New Table" }),
    runAssignments: vi.fn().mockResolvedValue({ decisions: [], warnings: [] }),
    lockAssignments: vi.fn().mockResolvedValue({}),
    cancelEvent: vi.fn().mockResolvedValue({}),
    publishEvent: vi.fn().mockResolvedValue({}),
  };
  const deps: ManageDeps = {
    api: api as unknown as ManageDeps["api"],
    isStaff: vi.fn().mockResolvedValue(opts.staff ?? true),
    timeZone: vi.fn().mockResolvedValue("America/New_York"),
    webAppUrl: "https://artemis.example.com",
    userFacingError: () => "Artemis could not complete that action.",
    formatAssignmentResult: () => "Assignment complete.",
    logger: { warn: vi.fn() },
    now: () => new Date("2026-12-05T12:00:00Z"),
  };
  return { api, deps };
}

function component(customId: string, extra: Record<string, unknown> = {}) {
  return {
    customId,
    guildId: "g1",
    member: {},
    memberPermissions: { has: () => false },
    user: { id: "staff1" },
    isStringSelectMenu: () => false,
    isUserSelectMenu: () => false,
    reply: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn().mockResolvedValue(undefined),
    deferUpdate: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
    showModal: vi.fn().mockResolvedValue(undefined),
    ...extra,
  };
}

function modal(customId: string, fields: Record<string, string>) {
  return {
    ...component(customId),
    isFromMessage: () => true,
    guild: { members: { fetch: vi.fn().mockResolvedValue({ displayName: "Riley" }) } },
    fields: {
      getTextInputValue: (name: string) => {
        if (!(name in fields)) throw new Error(`no field ${name}`);
        return fields[name];
      },
    },
  };
}

const lastContent = (i: { editReply: ReturnType<typeof vi.fn> }) =>
  (i.editReply.mock.calls.at(-1)?.[0] as { content: string }).content;

const apiCallCount = (api: ReturnType<typeof makeDeps>["api"]) =>
  Object.entries(api)
    .filter(([name]) => name !== "getEvent" && name !== "getEvents")
    .reduce((n, [, fn]) => n + fn.mock.calls.length, 0);

describe("Manage event staff gate", () => {
  const componentIds = [
    MANAGE_IDS.open("ev1"),
    MANAGE_IDS.home("ev1"),
    MANAGE_IDS.basics("ev1"),
    MANAGE_IDS.when("ev1"),
    MANAGE_IDS.reminders("ev1"),
    MANAGE_IDS.updatePost("ev1"),
    MANAGE_IDS.addTable("ev1"),
    MANAGE_IDS.pickHost("ev1"),
    MANAGE_IDS.editTable("ev1"),
    MANAGE_IDS.runSeating("ev1"),
    MANAGE_IDS.lockSeating("ev1"),
    MANAGE_IDS.lockSeatingConfirm("ev1"),
    MANAGE_IDS.cancelEvent("ev1"),
    MANAGE_IDS.cancelEventConfirm("ev1"),
    MANAGE_IDS.seriesThis("ev1", "tok"),
    MANAGE_IDS.seriesFollowing("ev1", "tok"),
  ];

  it.each(componentIds)("%s refuses a member who isn't staff and changes nothing", async (customId) => {
    const { api, deps } = makeDeps({ staff: false });
    const manage = createManageEvent(deps);
    const interaction = component(customId, {
      isStringSelectMenu: () => true,
      isUserSelectMenu: () => true,
      values: ["t1"],
      members: new Map(),
      users: new Map(),
    });
    expect(await manage.handleComponent(interaction as never)).toBe(true);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: STAFF_ONLY_MESSAGE }));
    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.editReply).not.toHaveBeenCalled();
    expect(apiCallCount(api)).toBe(0);
  });

  const modalIds = [
    MANAGE_IDS.basicsModal("ev1"),
    MANAGE_IDS.whenModal("ev1"),
    MANAGE_IDS.remindersModal("ev1"),
    MANAGE_IDS.newTableModal("ev1", "u5"),
    MANAGE_IDS.tableModal("ev1", "t1"),
  ];

  it.each(modalIds)("modal %s refuses a member who isn't staff and saves nothing", async (customId) => {
    const { api, deps } = makeDeps({ staff: false });
    const manage = createManageEvent(deps);
    const interaction = modal(customId, { title: "Hacked", when: "sat 1pm", softCap: "9", hardCap: "9" });
    expect(await manage.handleModal(interaction as never)).toBe(true);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: STAFF_ONLY_MESSAGE }));
    expect(apiCallCount(api)).toBe(0);
  });

  it("the Apps menu command refuses a member who isn't staff", async () => {
    const { api, deps } = makeDeps({ staff: false });
    const manage = createManageEvent(deps);
    const interaction = { ...component(""), targetMessage: { id: "m1", components: [] } };
    await manage.handleMessageCommand(interaction as never);
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: STAFF_ONLY_MESSAGE }));
    expect(api.getEvent).not.toHaveBeenCalled();
  });

  it("leaves ids that aren't the card's to the rest of the bot", async () => {
    const { deps } = makeDeps();
    const manage = createManageEvent(deps);
    expect(await manage.handleComponent(component("join:ev1") as never)).toBe(false);
    expect(await manage.handleModal(modal("host-modal:ev1", {}) as never)).toBe(false);
    expect(deps.isStaff).not.toHaveBeenCalled();
  });
});

describe("Manage event card for staff", () => {
  it("opens from the Apps menu on a post, finding the event from its buttons", async () => {
    const { api, deps } = makeDeps();
    const manage = createManageEvent(deps);
    const interaction = {
      ...component(""),
      targetMessage: { id: "m1", components: [{ components: [{ customId: "join:ev1" }, { customId: "me:ev1" }] }] },
    };
    await manage.handleMessageCommand(interaction as never);
    expect(api.getEvent).toHaveBeenCalledWith("ev1");
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: expect.any(Number) });
    expect(lastContent(interaction)).toContain("**Manage: Friday D&D**");
  });

  it("says so when the message isn't an Artemis post", async () => {
    const { deps } = makeDeps();
    const manage = createManageEvent(deps);
    const interaction = { ...component(""), targetMessage: { id: "other", components: [] } };
    await manage.handleMessageCommand(interaction as never);
    expect(lastContent(interaction)).toContain("isn't an Artemis event post");
  });

  it("opens the basics modal pre-filled", async () => {
    const { deps } = makeDeps();
    const manage = createManageEvent(deps);
    const interaction = component(MANAGE_IDS.basics("ev1"));
    await manage.handleComponent(interaction as never);
    const built = interaction.showModal.mock.calls[0][0].toJSON();
    expect(built.custom_id).toBe("mgm:basics:ev1");
    expect(built.components[0].components[0].value).toBe("Friday D&D");
  });

  it("opens the time modal with the server time zone and the current time", async () => {
    const { deps } = makeDeps();
    const manage = createManageEvent(deps);
    const interaction = component(MANAGE_IDS.when("ev1"));
    await manage.handleComponent(interaction as never);
    const input = interaction.showModal.mock.calls[0][0].toJSON().components[0].components[0];
    expect(input.label).toBe("When, in America/New_York");
    expect(input.value).toBe("Fri Dec 11 2026 7:00pm for 4h");
  });

  it("saves a new title and redraws the card", async () => {
    const { api, deps } = makeDeps();
    const manage = createManageEvent(deps);
    const interaction = modal(MANAGE_IDS.basicsModal("ev1"), { title: "Saturday D&D", description: "", imageUrl: "" });
    await manage.handleModal(interaction as never);
    expect(api.updateEvent).toHaveBeenCalledWith("ev1", { title: "Saturday D&D", actorDiscordId: "staff1" });
    expect(interaction.deferUpdate).toHaveBeenCalled();
    expect(lastContent(interaction)).toMatch(/^Saved\. The post is updated\./);
  });

  it("moves the event using the natural-language parser", async () => {
    const { api, deps } = makeDeps();
    const manage = createManageEvent(deps);
    const interaction = modal(MANAGE_IDS.whenModal("ev1"), { when: "sat 1pm for 3h" });
    await manage.handleModal(interaction as never);
    expect(api.updateEvent).toHaveBeenCalledWith("ev1", {
      startAt: "2026-12-05T18:00:00.000Z",
      endAt: "2026-12-05T21:00:00.000Z",
      actorDiscordId: "staff1",
    });
  });

  it("shows the parser's own message for a time it can't read, and saves nothing", async () => {
    const { api, deps } = makeDeps();
    const manage = createManageEvent(deps);
    const interaction = modal(MANAGE_IDS.whenModal("ev1"), { when: "whenever" });
    await manage.handleModal(interaction as never);
    expect(api.updateEvent).not.toHaveBeenCalled();
    expect(lastContent(interaction)).toContain("couldn't find a date and time");
  });

  it("changes a table's size", async () => {
    const { api, deps } = makeDeps();
    const manage = createManageEvent(deps);
    const interaction = modal(MANAGE_IDS.tableModal("ev1", "t1"), { title: "Dragon Table", softCap: "6", hardCap: "8" });
    await manage.handleModal(interaction as never);
    expect(api.updateTable).toHaveBeenCalledWith("ev1", "t1", { actorDiscordId: "staff1", softCap: 6, hardCap: 8 });
  });

  it("adds a table for the picked host without replacing theirs", async () => {
    const { api, deps } = makeDeps();
    const manage = createManageEvent(deps);
    const interaction = modal(MANAGE_IDS.newTableModal("ev1", "u5"), { title: "", softCap: "4", hardCap: "5" });
    await manage.handleModal(interaction as never);
    expect(api.createTable).toHaveBeenCalledWith(
      "ev1",
      expect.objectContaining({
        ambassadorDiscordId: "u5",
        ambassadorDisplayName: "Riley",
        softCap: 4,
        hardCap: 5,
        actorDiscordId: "staff1",
        ifHostHasTable: "reject",
      }),
    );
  });

  it("cancels only after the confirm step", async () => {
    const { api, deps } = makeDeps();
    const manage = createManageEvent(deps);
    const ask = component(MANAGE_IDS.cancelEvent("ev1"));
    await manage.handleComponent(ask as never);
    expect(api.cancelEvent).not.toHaveBeenCalled();
    expect(lastContent(ask)).toContain("**Cancel **Friday D&D**?**");
    const yes = component(MANAGE_IDS.cancelEventConfirm("ev1"));
    await manage.handleComponent(yes as never);
    expect(api.cancelEvent).toHaveBeenCalledWith("ev1", "staff1");
  });

  it("shows plain-language errors, never raw API text", async () => {
    const { api, deps } = makeDeps();
    api.lockAssignments.mockRejectedValue(Object.assign(new Error("API 500: {\"stack\":\"...\"}"), { status: 500 }));
    const manage = createManageEvent(deps);
    const interaction = component(MANAGE_IDS.lockSeatingConfirm("ev1"));
    await manage.handleComponent(interaction as never);
    expect(lastContent(interaction)).toMatch(/^Artemis could not complete that action\./);
    expect(lastContent(interaction)).not.toContain("stack");
  });
});

describe("series edits", () => {
  it("asks before saving, then applies to following events", async () => {
    const { api, deps } = makeDeps({ event: { seriesId: "s1" } });
    const manage = createManageEvent(deps);
    const submit = modal(MANAGE_IDS.basicsModal("ev1"), { title: "New name", description: "", imageUrl: "" });
    await manage.handleModal(submit as never);
    expect(api.updateEvent).not.toHaveBeenCalled();
    const question = submit.editReply.mock.calls.at(-1)?.[0] as { components: Array<{ toJSON(): any }> };
    const ids = question.components[0].toJSON().components.map((c: { custom_id: string }) => c.custom_id);
    const following = ids.find((id: string) => id.startsWith("mg:series-all:"));
    expect(ids[0]).toMatch(/^mg:series-this:ev1:/);

    await manage.handleComponent(component(following) as never);
    expect(api.updateEvent).toHaveBeenCalledWith("ev1", {
      title: "New name",
      actorDiscordId: "staff1",
      applyToFuture: true,
    });

    // The stored change is used once.
    await manage.handleComponent(component(following) as never);
    expect(api.updateEvent).toHaveBeenCalledTimes(1);
  });

  it("re-checks staff before saving a stored series change", async () => {
    const { api, deps } = makeDeps({ event: { seriesId: "s1" } });
    const manage = createManageEvent(deps);
    const submit = modal(MANAGE_IDS.basicsModal("ev1"), { title: "New name", description: "", imageUrl: "" });
    await manage.handleModal(submit as never);
    const token = [...(manage.pending as unknown as { entries: Map<string, unknown> }).entries.keys()][0];
    vi.mocked(deps.isStaff).mockResolvedValue(false);
    const click = component(MANAGE_IDS.seriesThis("ev1", token));
    await manage.handleComponent(click as never);
    expect(click.reply).toHaveBeenCalledWith(expect.objectContaining({ content: STAFF_ONLY_MESSAGE }));
    expect(api.updateEvent).not.toHaveBeenCalled();
  });
});

describe("PendingEdits", () => {
  it("only gives a change back to the person who made it, once, before it expires", () => {
    const store = new PendingEdits(1000);
    const token = store.put({ eventId: "ev1", userId: "u1", patch: { title: "x" } }, 0);
    expect(store.take(token, { eventId: "ev1", userId: "u2" }, 10)).toBeNull();
    expect(store.take(token, { eventId: "ev2", userId: "u1" }, 10)).toBeNull();
    expect(store.take(token, { eventId: "ev1", userId: "u1" }, 10)?.patch).toEqual({ title: "x" });
    expect(store.take(token, { eventId: "ev1", userId: "u1" }, 10)).toBeNull();

    const late = store.put({ eventId: "ev1", userId: "u1", patch: {} }, 0);
    expect(store.take(late, { eventId: "ev1", userId: "u1" }, 2000)).toBeNull();
  });

  it("drops expired changes when new ones arrive", () => {
    const store = new PendingEdits(1000);
    store.put({ eventId: "ev1", userId: "u1", patch: {} }, 0);
    store.put({ eventId: "ev1", userId: "u1", patch: {} }, 5000);
    expect(store.size).toBe(1);
  });
});

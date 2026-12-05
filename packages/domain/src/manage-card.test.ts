import { describe, expect, it } from "vitest";
import {
  MANAGE_IDS,
  ManageInputError,
  basicsPatch,
  eventIdFromPostCustomIds,
  eventPostView,
  formatReminderOffsets,
  manageCardView,
  parseManageCustomId,
  parseNaturalEventTime,
  parseReminderOffsets,
  parseShortageHours,
  signupPanelButtons,
  tableSizeInput,
  whenInputText,
  withManageRow,
  type ManageEventInput,
} from "./index.js";

const TZ = "America/New_York";

const event: ManageEventInput = {
  id: "ev1",
  guildId: "g1",
  channelId: "c1",
  messageId: "m1",
  title: "Friday D&D",
  description: "Bring dice",
  imageUrl: null,
  gameSystem: "D&D",
  status: "SCHEDULED",
  startAt: "2026-12-12T00:00:00.000Z", // Fri Dec 11, 7:00pm New York
  endAt: "2026-12-12T04:00:00.000Z",
  seriesId: null,
  tables: [
    {
      id: "t1",
      title: "Dragon Table",
      status: "OPEN",
      softCap: 5,
      hardCap: 6,
      ambassadorProfile: { discordUserId: "u9", displayName: "Sam" },
    },
    { id: "t2", title: "Old", status: "CANCELLED", softCap: 4, hardCap: 4, ambassadorProfile: null },
  ],
  eligibilityRules: [],
  attendeeReminderOffsetsMinutes: [1440, 120],
};

const allIds = (view: ReturnType<typeof manageCardView>) =>
  view.buttonRows.flat().map((b) => ("customId" in b ? b.customId : b.url));

describe("manage card ids", () => {
  it("round-trips component and modal ids", () => {
    expect(parseManageCustomId(MANAGE_IDS.basics("ev1"))).toEqual({
      kind: "component",
      action: "basics",
      eventId: "ev1",
      extra: null,
    });
    expect(parseManageCustomId(MANAGE_IDS.seriesFollowing("ev1", "abc"))).toMatchObject({
      action: "series-all",
      eventId: "ev1",
      extra: "abc",
    });
    expect(parseManageCustomId(MANAGE_IDS.tableModal("ev1", "t1"))).toEqual({
      kind: "modal",
      action: "table",
      eventId: "ev1",
      extra: "t1",
    });
  });

  it("ignores ids that aren't the card's", () => {
    expect(parseManageCustomId("join:ev1")).toBeNull();
    expect(parseManageCustomId("mg:delete-everything:ev1")).toBeNull();
    expect(parseManageCustomId("mg:basics")).toBeNull();
  });

  it("every card id fits Discord's 100-character limit with long ids", () => {
    const long = "c".repeat(30);
    for (const make of Object.values(MANAGE_IDS)) {
      expect((make as (a: string, b: string) => string)(long, "x".repeat(20)).length).toBeLessThanOrEqual(100);
    }
  });
});

describe("eventIdFromPostCustomIds", () => {
  it("finds the event from current and legacy post buttons", () => {
    expect(eventIdFromPostCustomIds([null, "join:ev1", "me:ev1"])).toBe("ev1");
    expect(eventIdFromPostCustomIds(["rsvp:ev2:NORMAL"])).toBe("ev2");
    expect(eventIdFromPostCustomIds(["something:else", undefined])).toBeNull();
  });
});

describe("members never see an edit control", () => {
  it("the public post has no manage button", () => {
    const post = eventPostView({ ...event, tables: [], assignments: [] });
    expect(post.rows.flat().some((b) => b.customId.startsWith("mg"))).toBe(false);
  });

  it("the personal panel has none unless the bot adds the staff row", () => {
    const rows = signupPanelButtons({
      eventId: "ev1",
      state: "NONE",
      phase: "OPEN",
      usesCategories: false,
      hostSingular: "DM",
      wording: { host: "DM", group: "table" } as never,
      category: null,
      backupAvailable: false,
      previousSignup: null,
      guests: [],
      hostedTable: null,
      released: false,
      tableTitle: null,
      assignmentsAt: null,
      signupOpensAt: null,
      notifications: null,
      actions: ["JOIN"],
    });
    expect(rows.flat().some((b) => b.customId.startsWith("mg"))).toBe(false);
    const staff = withManageRow(rows, "ev1");
    expect(staff.at(-1)).toEqual([{ customId: "mg:open:ev1", label: "Manage event", style: "secondary" }]);
  });

  it("the staff row never pushes a panel past Discord's five rows", () => {
    const full = Array.from({ length: 5 }, () => [{ customId: "x", label: "x", style: "secondary" as const }]);
    expect(withManageRow(full, "ev1")).toHaveLength(5);
  });
});

describe("manageCardView", () => {
  it("shows each section and its edit controls", () => {
    const view = manageCardView(event, { timeZone: TZ, webAppUrl: "https://artemis.example.com/" });
    expect(view.content).toContain("**Manage: Friday D&D**");
    expect(view.content).toContain("Fri Dec 11, 7:00pm to 11:00pm America/New_York");
    expect(view.content).toContain("https://discord.com/channels/g1/c1/m1");
    expect(view.content).toContain("• Dragon Table: <@u9>, 5 to 6 seats");
    expect(view.content).not.toContain("Old");
    expect(view.content).toContain("Anyone in the server.");
    expect(view.content).toContain("DM reminders: 1d, 2h before.");
    const ids = allIds(view);
    expect(ids).toEqual(
      expect.arrayContaining([
        "mg:basics:ev1",
        "mg:when:ev1",
        "mg:remind:ev1",
        "mg:post:ev1",
        "mg:addtable:ev1",
        "mg:run:ev1",
        "mg:lock:ev1",
        "mg:cancel:ev1",
        "https://artemis.example.com/events/ev1",
      ]),
    );
    expect(view.tableSelect?.options).toEqual([
      { label: "Dragon Table", description: "Sam, 5 to 6 seats", value: "t1" },
    ]);
    // Buttons plus the select fit Discord's five rows of five.
    expect(view.buttonRows.length + (view.tableSelect ? 1 : 0)).toBeLessThanOrEqual(5);
    expect(view.buttonRows.every((r) => r.length <= 5)).toBe(true);
  });

  it("hides seating buttons once seating is locked, and the select when there are no tables", () => {
    const locked = manageCardView({ ...event, assignmentLockedAt: "2026-12-10T00:00:00Z" }, { timeZone: TZ });
    expect(allIds(locked)).not.toContain("mg:lock:ev1");
    expect(allIds(locked)).toContain("mg:addtable:ev1");
    const none = manageCardView({ ...event, tables: [] }, { timeZone: TZ });
    expect(none.tableSelect).toBeNull();
    expect(allIds(none)).not.toContain("mg:run:ev1");
  });

  it("a cancelled event only offers the dashboard and refresh", () => {
    const view = manageCardView({ ...event, status: "CANCELLED" }, { timeZone: TZ, webAppUrl: "https://a.example" });
    expect(allIds(view)).toEqual(["https://a.example/events/ev1", "mg:home:ev1"]);
    expect(view.tableSelect).toBeNull();
  });

  it("explains series edits and lists sign-up rules", () => {
    const view = manageCardView(
      {
        ...event,
        seriesId: "s1",
        eligibilityRules: [{ signupRole: "TABLE_DM", allowedDiscordRoleIds: ["r1"], requiresApproval: true }],
      },
      { timeZone: TZ },
    );
    expect(view.content).toContain("**Series**");
    expect(view.content).toContain("DMs: one of <@&r1>; needs approval");
  });

  it("puts a notice first", () => {
    expect(manageCardView(event, { timeZone: TZ, notice: "Saved." }).content.startsWith("Saved.\n")).toBe(true);
  });
});

describe("whenInputText", () => {
  it("reads back to the same start and length", () => {
    const text = whenInputText(event.startAt, event.endAt, TZ);
    expect(text).toBe("Fri Dec 11 2026 7:00pm for 4h");
    const parsed = parseNaturalEventTime({ text, now: new Date("2026-12-05T12:00:00Z"), timeZone: TZ });
    expect(parsed.startAt.toISOString()).toBe(event.startAt);
    expect(parsed.endAt.toISOString()).toBe(event.endAt);
  });

  it("uses minutes for lengths that aren't whole hours", () => {
    const text = whenInputText("2026-12-12T00:30:00Z", "2026-12-12T02:00:00Z", TZ);
    expect(text).toBe("Fri Dec 11 2026 7:30pm for 90m");
    const parsed = parseNaturalEventTime({ text, now: new Date("2026-12-05T12:00:00Z"), timeZone: TZ });
    expect(parsed.durationMinutes).toBe(90);
  });
});

describe("reminder inputs", () => {
  it("reads and writes offsets", () => {
    expect(parseReminderOffsets("24h, 2h")).toEqual([1440, 120]);
    expect(parseReminderOffsets("1d 90m 3")).toEqual([1440, 180, 90]);
    expect(parseReminderOffsets("none")).toEqual([]);
    expect(parseReminderOffsets("")).toEqual([]);
    expect(formatReminderOffsets([120, 1440, 90])).toBe("1d, 2h, 90m");
    expect(parseReminderOffsets(formatReminderOffsets([1440, 120]))).toEqual([1440, 120]);
  });

  it("refuses what the API would refuse, in plain words", () => {
    expect(() => parseReminderOffsets("10m")).toThrow(ManageInputError);
    expect(() => parseReminderOffsets("1h 2h 3h 4h")).toThrow("at most 3");
    expect(() => parseReminderOffsets("tomorrow")).toThrow('couldn\'t read "tomorrow"');
  });

  it("reads the shortage alert hours", () => {
    expect(parseShortageHours("48")).toBe(48);
    expect(parseShortageHours("48h")).toBe(48);
    expect(parseShortageHours("")).toBeNull();
    expect(() => parseShortageHours("500")).toThrow(ManageInputError);
  });
});

describe("basicsPatch", () => {
  it("sends only what changed and clears blanks", () => {
    expect(basicsPatch(event, { title: "Friday D&D", description: "Bring dice", imageUrl: "" })).toEqual({});
    expect(basicsPatch(event, { title: " New ", description: "", imageUrl: "https://x.example/a.png" })).toEqual({
      title: "New",
      description: null,
      imageUrl: "https://x.example/a.png",
    });
  });
});

describe("tableSizeInput", () => {
  it("keeps blanks and checks the sizes", () => {
    expect(tableSizeInput({ softCap: 5, hardCap: 6 }, { softCap: "", hardCap: "8" })).toEqual({ softCap: 5, hardCap: 8 });
    expect(tableSizeInput({ softCap: 5, hardCap: 6 }, { softCap: "7", hardCap: "" })).toEqual({ softCap: 7, hardCap: 7 });
    expect(() => tableSizeInput({ softCap: 5, hardCap: 6 }, { softCap: "6", hardCap: "4" })).toThrow(ManageInputError);
    expect(() => tableSizeInput({ softCap: 5, hardCap: 6 }, { softCap: "lots", hardCap: "" })).toThrow("whole number");
  });
});

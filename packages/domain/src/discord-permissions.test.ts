import { describe, expect, it } from "vitest";
import {
  BOT_INSTALL_PERMISSIONS,
  MANAGE_GUILD,
  PERM,
  managesDiscordServer,
  channelPermissions,
  guildPermissions,
  has,
  roleChoices,
  rolesWithoutStaffCommand,
  setupChecklist,
  type SetupInput,
} from "./discord-permissions.js";

const G = "1000";
const BOT = "2000";
const s = (n: bigint) => n.toString();

const roles = [
  { id: G, name: "@everyone", position: 0, permissions: s(PERM.VIEW_CHANNEL | PERM.SEND_MESSAGES | PERM.READ_MESSAGE_HISTORY) },
  {
    id: "r-bot",
    name: "Artemis",
    position: 5,
    managed: true,
    permissions: s(PERM.MANAGE_ROLES | PERM.EMBED_LINKS | PERM.CREATE_PRIVATE_THREADS | PERM.SEND_MESSAGES_IN_THREADS),
  },
  { id: "r-staff", name: "Staff", position: 3, permissions: "0" },
  { id: "r-mod", name: "Mods", position: 8, permissions: "0" },
];

function input(over: Partial<SetupInput> = {}, settings: Partial<SetupInput["settings"]> = {}): SetupInput {
  return {
    guildId: G,
    botId: BOT,
    botRoleIds: ["r-bot"],
    roles,
    membersIntent: true,
    eventChannel: { id: "c1", name: "events", type: 0, overwrites: [] },
    postedEvents: 1,
    ...over,
    settings: {
      defaultTimezone: "America/New_York",
      defaultEventChannelId: "c1",
      staffRoleIds: ["r-staff"],
      adminRoleIds: ["r-mod"],
      ambassadorRoleIds: [],
      normalRoleIds: [],
      heroicRoleIds: [],
      nativeEventsEnabled: false,
      attendeeDmsEnabled: false,
      ...settings,
    },
  };
}

const status = (checks: ReturnType<typeof setupChecklist>, id: string) => checks.find((c) => c.id === id)?.status;

describe("Discord permissions and setup checklist (Q07)", () => {
  it("adds role permissions to @everyone, and Administrator grants all", () => {
    const base = guildPermissions(G, roles, ["r-bot"]);
    expect(has(base, PERM.MANAGE_ROLES)).toBe(true);
    expect(has(base, PERM.SEND_MESSAGES)).toBe(true);
    const admin = guildPermissions(G, [...roles, { id: "r-a", name: "A", position: 1, permissions: s(PERM.ADMINISTRATOR) }], ["r-a"]);
    expect(has(admin, PERM.CREATE_EVENTS)).toBe(true);
  });

  it("applies channel overwrites: everyone, then roles, then the member", () => {
    const base = guildPermissions(G, roles, ["r-bot"]);
    const denyEveryone = [{ id: G, type: 0, allow: "0", deny: s(PERM.VIEW_CHANNEL) }];
    expect(has(channelPermissions(base, G, denyEveryone, ["r-bot"], BOT), PERM.VIEW_CHANNEL)).toBe(false);
    const allowRole = [...denyEveryone, { id: "r-bot", type: 0, allow: s(PERM.VIEW_CHANNEL), deny: "0" }];
    expect(has(channelPermissions(base, G, allowRole, ["r-bot"], BOT), PERM.VIEW_CHANNEL)).toBe(true);
    const denyMember = [...allowRole, { id: BOT, type: 1, allow: "0", deny: s(PERM.VIEW_CHANNEL) }];
    expect(has(channelPermissions(base, G, denyMember, ["r-bot"], BOT), PERM.VIEW_CHANNEL)).toBe(false);
  });

  it("marks roles at or above the bot as not assignable, but still lists them", () => {
    const choices = roleChoices(G, roles, 5);
    expect(choices.map((r) => r.id)).toEqual(["r-mod", "r-bot", "r-staff"]);
    expect(choices.find((r) => r.id === "r-mod")!.assignable).toBe(false);
    expect(choices.find((r) => r.id === "r-staff")!.assignable).toBe(true);
    expect(choices.find((r) => r.id === "r-bot")!.assignable).toBe(false);
  });

  it("passes a ready server", () => {
    const checks = setupChecklist(input({}, { ambassadorRoleIds: ["r-staff"] }));
    expect(checks.filter((c) => c.status !== "ok")).toEqual([
      expect.objectContaining({ id: "pins", status: "warn" }),
    ]);
  });

  it("names what is missing in the event channel", () => {
    const overwrites = [{ id: "r-bot", type: 0, allow: "0", deny: s(PERM.CREATE_PRIVATE_THREADS) }];
    const checks = setupChecklist(input({ eventChannel: { id: "c1", name: "events", type: 0, overwrites } }));
    const c = checks.find((x) => x.id === "event-channel")!;
    expect(c.status).toBe("fail");
    expect(c.detail).toContain("Create Private Threads");
  });

  it("shows a deleted channel, deleted roles and an empty admin list", () => {
    const checks = setupChecklist(input({ eventChannel: null }, { adminRoleIds: [], staffRoleIds: ["gone"] }));
    expect(status(checks, "event-channel")).toBe("fail");
    expect(checks.find((c) => c.id === "configured-roles")!.detail).toContain("Staff: gone");
    expect(status(checks, "admin-roles")).toBe("warn");
    expect(status(checks, "host-roles")).toBe("warn");
  });

  it("checks the intent, time zone, events permission and test event", () => {
    const checks = setupChecklist(
      input({ membersIntent: false, postedEvents: 0 }, { defaultTimezone: "Mars/Olympus", nativeEventsEnabled: true }),
    );
    expect(status(checks, "members-intent")).toBe("fail");
    expect(status(checks, "timezone")).toBe("fail");
    expect(status(checks, "create-events")).toBe("fail");
    expect(status(checks, "test-event")).toBe("warn");
  });

  it("finds staff roles that can't see the staff-only /event command", () => {
    const withPerms = [
      ...roles,
      { id: "r-events", name: "Event crew", position: 2, permissions: s(PERM.MANAGE_EVENTS) },
      { id: "r-admin", name: "Admins", position: 9, permissions: s(PERM.ADMINISTRATOR) },
    ];
    const ids = ["r-staff", "r-events", "r-admin", "r-gone"];
    // No overrides: only Manage Events or Administrator can see it; deleted roles are skipped.
    expect(rolesWithoutStaffCommand(G, withPerms, ids, [])).toEqual(["r-staff"]);
    // An Integrations override for the role shows or hides it.
    expect(rolesWithoutStaffCommand(G, withPerms, ids, [{ id: "r-staff", type: 1, permission: true }])).toEqual([]);
    expect(rolesWithoutStaffCommand(G, withPerms, ids, [{ id: "r-events", type: 1, permission: false }])).toEqual([
      "r-staff",
      "r-events",
    ]);
    // An @everyone override applies to roles without their own; Administrator always sees it.
    expect(rolesWithoutStaffCommand(G, withPerms, ids, [{ id: G, type: 1, permission: false }])).toEqual([
      "r-staff",
      "r-events",
    ]);
    expect(rolesWithoutStaffCommand(G, withPerms, ids, [{ id: G, type: 1, permission: true }])).toEqual([]);
  });

  it("warns in the checklist when a staff role can't see /event, and skips the check when overrides are unknown", () => {
    const checks = setupChecklist(input({ eventCommandOverrides: [] }));
    const staff = checks.find((c) => c.id === "staff-command");
    expect(staff?.status).toBe("warn");
    expect(staff?.detail).toContain("Staff, Mods");
    expect(status(setupChecklist(input({ eventCommandOverrides: [{ id: G, type: 1, permission: true }] })), "staff-command")).toBe("ok");
    expect(status(setupChecklist(input()), "staff-command")).toBeUndefined();
  });
});

describe("managesDiscordServer", () => {
  it("lets the owner in", () => {
    expect(managesDiscordServer({ owner: true, permissions: "0" })).toBe(true);
  });
  it("lets Manage Server or Administrator in", () => {
    expect(managesDiscordServer({ permissions: String(MANAGE_GUILD) })).toBe(true);
    expect(managesDiscordServer({ permissions: String(PERM.ADMINISTRATOR) })).toBe(true);
  });
  it("keeps everyone else out, including bad input", () => {
    expect(managesDiscordServer({ permissions: String(PERM.MANAGE_EVENTS) })).toBe(false);
    expect(managesDiscordServer({})).toBe(false);
    expect(managesDiscordServer({ permissions: "not a number" })).toBe(false);
  });
});

describe("BOT_INSTALL_PERMISSIONS", () => {
  it("asks for what the setup check needs and never Administrator", () => {
    expect(BOT_INSTALL_PERMISSIONS & PERM.ADMINISTRATOR).toBe(0n);
    for (const bit of [PERM.SEND_MESSAGES, PERM.MANAGE_ROLES, PERM.CREATE_PRIVATE_THREADS, PERM.PIN_MESSAGES]) {
      expect(BOT_INSTALL_PERMISSIONS & bit).toBe(bit);
    }
  });
});

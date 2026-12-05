import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activeGuild,
  activeGuildRoles,
  configuredPlatformAdminIds,
  dashboardGuildCandidates,
  DashboardSession,
  guildAccessMessage,
  hasAllowedRoleForGuild,
  withAddedGuild,
  canEditSettings,
  isDashboardSession,
  isPlatformAdmin,
} from "./auth.js";

function makeSession(overrides: Partial<DashboardSession> = {}): DashboardSession {
  return {
    discordUserId: "u1",
    username: "tester",
    guilds: [
      { guildId: "g1", name: "Guild One", roles: ["role-staff"], managesServer: false },
      { guildId: "g2", name: "Guild Two", roles: [], managesServer: false },
    ],
    activeGuildId: "g1",
    isPlatformAdmin: false,
    createdAt: Date.now(),
    ...overrides,
  };
}

describe("hasAllowedRoleForGuild", () => {
  it("keeps members out when no roles are picked yet", () => {
    expect(hasAllowedRoleForGuild([], {})).toBe(false);
    expect(hasAllowedRoleForGuild(["whatever"], { staffRoleIds: [], adminRoleIds: [] })).toBe(false);
  });

  it("always lets server managers in, with or without roles picked", () => {
    expect(hasAllowedRoleForGuild([], {}, true)).toBe(true);
    expect(hasAllowedRoleForGuild(["role-c"], { staffRoleIds: ["role-a"] }, true)).toBe(true);
  });

  it("allows a member with a matching staff role", () => {
    expect(hasAllowedRoleForGuild(["role-a"], { staffRoleIds: ["role-a"], adminRoleIds: [] })).toBe(true);
  });

  it("allows a member with a matching admin role", () => {
    expect(hasAllowedRoleForGuild(["role-b"], { staffRoleIds: [], adminRoleIds: ["role-b"] })).toBe(true);
  });

  it("rejects a member with none of the configured roles", () => {
    expect(hasAllowedRoleForGuild(["role-c"], { staffRoleIds: ["role-a"], adminRoleIds: ["role-b"] })).toBe(false);
  });
});

describe("platform admin allowlist", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is empty by default", () => {
    vi.stubEnv("PLATFORM_ADMIN_DISCORD_USER_IDS", "");
    expect(configuredPlatformAdminIds()).toEqual([]);
    expect(isPlatformAdmin("anyone")).toBe(false);
  });

  it("parses a comma-separated list and matches membership", () => {
    vi.stubEnv("PLATFORM_ADMIN_DISCORD_USER_IDS", " 111, 222 ,333");
    expect(configuredPlatformAdminIds()).toEqual(["111", "222", "333"]);
    expect(isPlatformAdmin("222")).toBe(true);
    expect(isPlatformAdmin("444")).toBe(false);
  });
});

describe("activeGuild / activeGuildRoles", () => {
  it("finds the guild matching activeGuildId", () => {
    const session = makeSession();
    expect(activeGuild(session)?.guildId).toBe("g1");
    expect(activeGuildRoles(session)).toEqual(["role-staff"]);
  });

  it("returns an empty roles array when active guild isn't in the session's guild list", () => {
    const session = makeSession({ activeGuildId: "missing" });
    expect(activeGuild(session)).toBeUndefined();
    expect(activeGuildRoles(session)).toEqual([]);
  });
});

describe("guildAccessMessage", () => {
  it("says only server managers get in when no roles are picked", () => {
    expect(guildAccessMessage(null)).toMatch(/only the server owner/i);
    expect(guildAccessMessage({ staffRoleIds: [], adminRoleIds: [] })).toMatch(/only the server owner/i);
  });

  it("names the picked roles when there are some", () => {
    expect(guildAccessMessage({ staffRoleIds: ["r1"], adminRoleIds: [] })).toMatch(/staff and admin roles picked/i);
  });
});

describe("isDashboardSession", () => {
  it("accepts a well-formed current-shape session", () => {
    expect(isDashboardSession(makeSession())).toBe(true);
  });

  it("rejects the pre-multi-guild session shape (flat roles[], no guilds/activeGuildId)", () => {
    // A real cookie payload captured from a session written before the multi-guild
    // rollout — still HMAC-valid (SESSION_SECRET unchanged), but structurally stale.
    const staleSession = {
      discordUserId: "613530842177994772",
      username: "mooreoff",
      avatar: "58207b474befc3da5478041c696a5fb5",
      roles: ["1191001315262861392"],
      createdAt: 1785421550698,
    };
    expect(isDashboardSession(staleSession)).toBe(false);
  });

  it("rejects garbage/non-object payloads", () => {
    expect(isDashboardSession(null)).toBe(false);
    expect(isDashboardSession(undefined)).toBe(false);
    expect(isDashboardSession("not an object")).toBe(false);
    expect(isDashboardSession(42)).toBe(false);
  });

  it("rejects a session missing activeGuildId", () => {
    const session = makeSession();
    const { activeGuildId: _activeGuildId, ...withoutActiveGuildId } = session;
    expect(isDashboardSession(withoutActiveGuildId)).toBe(false);
  });

  it("rejects a session where guilds isn't an array", () => {
    expect(isDashboardSession({ ...makeSession(), guilds: "g1" })).toBe(false);
  });

  it("rejects a session from before the closed-by-default gate", () => {
    expect(isDashboardSession({ ...makeSession(), guilds: [{ guildId: "g1", name: "One", roles: [] }] })).toBe(false);
  });
});

describe("dashboardGuildCandidates", () => {
  // Shape of the real /api/v1/guilds response (GuildSettingsService.listManagedGuilds).
  const managed = [
    { guildId: "g1", name: "Stored One" },
    { guildId: "g2", name: null },
    { guildId: "g3", name: "Stored Three" },
  ];
  const memberOf = [
    { id: "g1", name: "Discord One" },
    { id: "g2", name: "Discord Two" },
    { id: "other", name: "Unmanaged" },
  ];

  it("matches managed guild objects against the user's Discord memberships", () => {
    expect(dashboardGuildCandidates(managed, memberOf, false)).toEqual([
      { guildId: "g1", name: "Discord One", isMember: true },
      { guildId: "g2", name: "Discord Two", isMember: true },
    ]);
  });

  it("returns nothing for a non-admin in no managed guild", () => {
    expect(dashboardGuildCandidates(managed, [{ id: "other", name: "x" }], false)).toEqual([]);
  });

  it("gives a platform admin every managed guild, naming non-member guilds from storage", () => {
    expect(dashboardGuildCandidates(managed, memberOf, true)).toEqual([
      { guildId: "g1", name: "Discord One", isMember: true },
      { guildId: "g2", name: "Discord Two", isMember: true },
      { guildId: "g3", name: "Stored Three", isMember: false },
    ]);
  });

  it("falls back to the guild ID when no name is known", () => {
    expect(dashboardGuildCandidates([{ guildId: "g9", name: null }], [], true)).toEqual([
      { guildId: "g9", name: "g9", isMember: false },
    ]);
  });
});

describe("withAddedGuild", () => {
  it("adds a just-added server the API doesn't list yet", () => {
    expect(withAddedGuild([{ guildId: "g1", name: "One" }], { id: "g2", name: "Two" })).toEqual([
      { guildId: "g1", name: "One" },
      { guildId: "g2", name: "Two" },
    ]);
  });

  it("leaves the list alone when the server is already there or nothing was added", () => {
    const managed = [{ guildId: "g1", name: "One" }];
    expect(withAddedGuild(managed, { id: "g1", name: "One" })).toBe(managed);
    expect(withAddedGuild(managed, undefined)).toBe(managed);
  });
});

describe("canEditSettings", () => {
  const guild = (roles: string[], managesServer = false) =>
    makeSession({ guilds: [{ guildId: "g1", name: "One", roles, managesServer }] });

  it("lets server managers and platform admins edit, roles or not", () => {
    expect(canEditSettings(guild([], true), [])).toBe(true);
    expect(canEditSettings(guild([], true), ["admin"])).toBe(true);
    expect(canEditSettings({ ...guild([]), isPlatformAdmin: true }, [])).toBe(true);
  });

  it("lets the picked admin roles edit", () => {
    expect(canEditSettings(guild(["admin"]), ["admin"])).toBe(true);
  });

  it("keeps staff out, including when no admin roles are picked", () => {
    expect(canEditSettings(guild(["role-staff"]), ["admin"])).toBe(false);
    expect(canEditSettings(guild(["role-staff"]), [])).toBe(false);
  });
});

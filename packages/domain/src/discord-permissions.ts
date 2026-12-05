// Q07: work out what the Artemis bot can do in a server and a channel from
// Discord's role and overwrite data, and turn it into a setup checklist.
// Pure, so it is tested without Discord.

export const PERM = {
  ADMINISTRATOR: 1n << 3n,
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  MANAGE_ROLES: 1n << 28n,
  MANAGE_EVENTS: 1n << 33n,
  MANAGE_THREADS: 1n << 34n,
  CREATE_PRIVATE_THREADS: 1n << 36n,
  SEND_MESSAGES_IN_THREADS: 1n << 38n,
  CREATE_EVENTS: 1n << 44n,
  PIN_MESSAGES: 1n << 51n,
} as const;

const ALL = (1n << 64n) - 1n;

/** Manage Server, for the "who may add Artemis / open its dashboard" check. */
export const MANAGE_GUILD = 1n << 5n;

/**
 * What the bot asks for when someone adds it to a server: exactly what the
 * setup check looks for, nothing more (no Administrator).
 */
export const BOT_INSTALL_PERMISSIONS =
  PERM.VIEW_CHANNEL |
  PERM.SEND_MESSAGES |
  PERM.EMBED_LINKS |
  PERM.READ_MESSAGE_HISTORY |
  PERM.MANAGE_ROLES |
  PERM.MANAGE_EVENTS |
  PERM.CREATE_PRIVATE_THREADS |
  PERM.SEND_MESSAGES_IN_THREADS |
  PERM.CREATE_EVENTS |
  PERM.PIN_MESSAGES;

/**
 * True for a server's owner, or anyone with Manage Server or Administrator,
 * from a `/users/@me/guilds` entry (`permissions` is a decimal string).
 */
export function managesDiscordServer(guild: { owner?: boolean; permissions?: string | null }): boolean {
  if (guild.owner) return true;
  if (!guild.permissions) return false;
  let perms: bigint;
  try {
    perms = BigInt(guild.permissions);
  } catch {
    return false;
  }
  return Boolean(perms & PERM.ADMINISTRATOR) || Boolean(perms & MANAGE_GUILD);
}

export type DiscordRoleInfo = { id: string; name: string; position: number; permissions: string; managed?: boolean };
export type Overwrite = { id: string; type: number; allow: string; deny: string };

/** Server-wide permissions for a member with these roles. */
export function guildPermissions(guildId: string, roles: DiscordRoleInfo[], memberRoleIds: string[]): bigint {
  let perms = BigInt(roles.find((r) => r.id === guildId)?.permissions ?? "0");
  for (const id of memberRoleIds) {
    const role = roles.find((r) => r.id === id);
    if (role) perms |= BigInt(role.permissions);
  }
  return perms & PERM.ADMINISTRATOR ? ALL : perms;
}

/** Permissions in one channel, applying overwrites in Discord's order. */
export function channelPermissions(
  base: bigint,
  guildId: string,
  overwrites: Overwrite[],
  memberRoleIds: string[],
  memberId: string,
): bigint {
  if (base & PERM.ADMINISTRATOR || base === ALL) return ALL;
  let perms = base;
  const everyone = overwrites.find((o) => o.id === guildId);
  if (everyone) perms = (perms & ~BigInt(everyone.deny)) | BigInt(everyone.allow);
  let allow = 0n;
  let deny = 0n;
  for (const o of overwrites) {
    if (o.type === 0 && memberRoleIds.includes(o.id)) {
      allow |= BigInt(o.allow);
      deny |= BigInt(o.deny);
    }
  }
  perms = (perms & ~deny) | allow;
  const member = overwrites.find((o) => o.type === 1 && o.id === memberId);
  if (member) perms = (perms & ~BigInt(member.deny)) | BigInt(member.allow);
  return perms;
}

export function has(perms: bigint, bit: bigint) {
  return (perms & bit) === bit;
}

/** Highest role position the bot holds; it can only manage roles below it. */
export function topPosition(roles: DiscordRoleInfo[], memberRoleIds: string[]): number {
  return Math.max(0, ...roles.filter((r) => memberRoleIds.includes(r.id)).map((r) => r.position));
}

export type RoleChoice = {
  id: string;
  name: string;
  position: number;
  managed: boolean;
  // The bot could give this role to people. Gates and staff/admin access only
  // need the role to exist, so non-assignable roles are still valid there.
  assignable: boolean;
};

export function roleChoices(guildId: string, roles: DiscordRoleInfo[], botTop: number): RoleChoice[] {
  return roles
    .filter((r) => r.id !== guildId)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({
      id: r.id,
      name: r.name,
      position: r.position,
      managed: Boolean(r.managed),
      assignable: !r.managed && r.position < botTop,
    }));
}

/** A slash command permission override from Server Settings → Integrations. Type 1 is a role, 2 a user, 3 a channel. */
export type CommandOverride = { id: string; type: number; permission: boolean };

/**
 * Configured roles whose members, holding only that role, can't see the
 * staff-only /event command. Discord hides it from anyone without Manage
 * Events unless an Integrations override for the role (or @everyone) allows
 * it. Pass command-level overrides merged over app-level ones.
 */
export function rolesWithoutStaffCommand(
  guildId: string,
  roles: DiscordRoleInfo[],
  roleIds: string[],
  overrides: CommandOverride[],
): string[] {
  const everyone = overrides.find((o) => o.type === 1 && o.id === guildId);
  return [...new Set(roleIds)].filter((id) => {
    if (!roles.some((r) => r.id === id)) return false; // deleted roles are reported separately
    const perms = guildPermissions(guildId, roles, [id]);
    if (has(perms, PERM.ADMINISTRATOR)) return false;
    const own = overrides.find((o) => o.type === 1 && o.id === id);
    if (own) return !own.permission;
    if (everyone) return !everyone.permission;
    return !has(perms, PERM.MANAGE_EVENTS);
  });
}

export type CheckStatus = "ok" | "warn" | "fail";
export type SetupCheck = { id: string; label: string; status: CheckStatus; detail?: string };

export type SetupInput = {
  guildId: string;
  botId: string;
  botRoleIds: string[];
  roles: DiscordRoleInfo[];
  membersIntent: boolean | null;
  settings: {
    defaultTimezone: string;
    defaultEventChannelId: string | null;
    staffRoleIds: string[];
    adminRoleIds: string[];
    ambassadorRoleIds: string[];
    normalRoleIds: string[];
    heroicRoleIds: string[];
    nativeEventsEnabled: boolean;
    attendeeDmsEnabled: boolean;
  };
  // The default event channel as Discord reports it, or null if missing.
  eventChannel: { id: string; name: string; type: number; overwrites: Overwrite[] } | null;
  postedEvents: number;
  // Overrides for the /event command, or null/absent if they couldn't be read
  // (then the check is skipped rather than guessed).
  eventCommandOverrides?: CommandOverride[] | null;
};

function check(id: string, label: string, ok: boolean, detail: string, failAs: CheckStatus = "fail"): SetupCheck {
  return ok ? { id, label, status: "ok" } : { id, label, status: failAs, detail };
}

function validTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function setupChecklist(input: SetupInput): SetupCheck[] {
  const { guildId, settings: s } = input;
  const base = guildPermissions(guildId, input.roles, input.botRoleIds);
  const checks: SetupCheck[] = [];

  checks.push(
    check(
      "members-intent",
      "Server Members intent",
      input.membersIntent !== false,
      "Turn on Server Members Intent for the bot in the Discord Developer Portal (Bot → Privileged Gateway Intents).",
    ),
  );
  checks.push(
    check(
      "manage-roles",
      "Manage Roles",
      has(base, PERM.MANAGE_ROLES),
      "Artemis needs Manage Roles to give players their event role.",
    ),
  );

  const top = topPosition(input.roles, input.botRoleIds);
  checks.push(
    check(
      "role-position",
      "Artemis role position",
      top > 1,
      "Move the Artemis role higher in Server Settings → Roles. It can only manage roles below it.",
      "warn",
    ),
  );

  checks.push(check("timezone", "Time zone", validTimeZone(s.defaultTimezone), `"${s.defaultTimezone}" is not a known time zone.`));

  if (!s.defaultEventChannelId) {
    checks.push({ id: "event-channel", label: "Event channel", status: "fail", detail: "Pick a default event channel." });
  } else if (!input.eventChannel) {
    checks.push({
      id: "event-channel",
      label: "Event channel",
      status: "fail",
      detail: "The default event channel was deleted or Artemis cannot see it. Pick another.",
    });
  } else {
    const c = input.eventChannel;
    const perms = channelPermissions(base, guildId, c.overwrites, input.botRoleIds, input.botId);
    const missing = (
      [
        ["View Channel", PERM.VIEW_CHANNEL],
        ["Send Messages", PERM.SEND_MESSAGES],
        ["Embed Links", PERM.EMBED_LINKS],
        ["Read Message History", PERM.READ_MESSAGE_HISTORY],
        ["Create Private Threads", PERM.CREATE_PRIVATE_THREADS],
        ["Send Messages in Threads", PERM.SEND_MESSAGES_IN_THREADS],
      ] as const
    )
      .filter(([, bit]) => !has(perms, bit))
      .map(([name]) => name);
    checks.push(
      check(
        "event-channel",
        `Event channel #${c.name}`,
        missing.length === 0,
        `Artemis is missing in this channel: ${missing.join(", ")}.`,
      ),
    );
    checks.push(
      check(
        "pins",
        "Pin messages (weekly digest)",
        has(perms, PERM.PIN_MESSAGES) || has(perms, PERM.MANAGE_MESSAGES),
        "Give Artemis Pin Messages if you want a pinned weekly digest.",
        "warn",
      ),
    );
  }

  if (s.nativeEventsEnabled) {
    checks.push(
      check(
        "create-events",
        "Create Events",
        has(base, PERM.CREATE_EVENTS) || has(base, PERM.MANAGE_EVENTS),
        "Discord's Events tab listing is on, but Artemis cannot create events. Give it Create Events.",
      ),
    );
  }

  // Configured roles that no longer exist stay visible as broken.
  const known = new Set(input.roles.map((r) => r.id));
  const lists: Array<[string, string[]]> = [
    ["Admin", s.adminRoleIds],
    ["Staff", s.staffRoleIds],
    ["Ambassador", s.ambassadorRoleIds],
    ["Regular", s.normalRoleIds],
    ["Heroic", s.heroicRoleIds],
  ];
  const broken = lists.flatMap(([name, ids]) => ids.filter((id) => !known.has(id)).map((id) => `${name}: ${id}`));
  checks.push(
    check("configured-roles", "Configured roles exist", broken.length === 0, `These roles were deleted: ${broken.join(", ")}.`),
  );
  checks.push(
    check(
      "admin-roles",
      "Admin roles set",
      s.adminRoleIds.length > 0,
      "No admin roles yet, so only the server owner and people with Manage Server can change settings. Pick an admin role to share that.",
      "warn",
    ),
  );
  checks.push(
    check(
      "staff-roles",
      "Staff roles set",
      s.staffRoleIds.length > 0 || s.adminRoleIds.length > 0,
      "No staff roles yet, so only the server owner and people with Manage Server can open the dashboard or run /event. Pick the roles your organizers have.",
      "warn",
    ),
  );
  checks.push(
    check(
      "host-roles",
      "GM roles set",
      s.ambassadorRoleIds.length > 0,
      "No Ambassador (GM) roles yet, so any member can sign up to run a table or be a backup GM. Pick the roles your GMs have.",
      "warn",
    ),
  );

  if (input.eventCommandOverrides) {
    const hidden = rolesWithoutStaffCommand(
      guildId,
      input.roles,
      [...s.staffRoleIds, ...s.adminRoleIds],
      input.eventCommandOverrides,
    );
    const names = hidden.map((id) => input.roles.find((r) => r.id === id)?.name ?? id);
    checks.push(
      check(
        "staff-command",
        "Staff can see /event",
        hidden.length === 0,
        `Discord hides /event from members whose only staff role is ${names.join(", ")}. ` +
          "Give the role Manage Events in Server Settings → Roles, or allow it for /event in Server Settings → Integrations → Artemis.",
        "warn",
      ),
    );
  }

  checks.push(
    check(
      "test-event",
      "Test event posted",
      input.postedEvents > 0,
      "Create an event and publish it to check the post, buttons and thread end to end.",
      "warn",
    ),
  );
  return checks;
}

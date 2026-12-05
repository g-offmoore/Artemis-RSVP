import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

const sessionCookie = "artemis_session";

export type GuildMembership = {
  guildId: string;
  name: string;
  roles: string[];
  /** Owner, Manage Server or Administrator in Discord at sign-in. */
  managesServer: boolean;
};

export type DashboardSession = {
  discordUserId: string;
  username: string;
  avatar?: string;
  guilds: GuildMembership[];
  activeGuildId: string;
  isPlatformAdmin: boolean;
  createdAt: number;
};

export async function requireSession(): Promise<DashboardSession> {
  const session = await readSession();
  if (!session) redirect("/api/auth/login");
  return session;
}

export async function readSession(): Promise<DashboardSession | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(sessionCookie)?.value;
  if (!raw) return null;

  const [payload, signature] = raw.split(".");
  if (!payload || !signature) return null;

  const expected = sign(payload);
  if (!safeEqual(signature, expected)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return isDashboardSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * A validly-signed cookie from before a session-shape change (e.g. the old flat
 * `roles: string[]` shape, pre-multi-guild) still has a valid HMAC signature since
 * SESSION_SECRET didn't change — but it's missing fields the app now depends on
 * (activeGuildId, guilds). Without this check it parses "successfully" into a
 * DashboardSession-shaped object with undefined fields, which then crashes deep in
 * a Server Component render instead of failing closed here. Treat unrecognized
 * shapes as no session, so requireSession() sends the user back through login.
 */
export function isDashboardSession(value: unknown): value is DashboardSession {
  if (typeof value !== "object" || value === null) return false;
  const session = value as Record<string, unknown>;
  return (
    typeof session.discordUserId === "string" &&
    typeof session.activeGuildId === "string" &&
    typeof session.isPlatformAdmin === "boolean" &&
    Array.isArray(session.guilds) &&
    // Sessions from before the closed-by-default gate (2026-12-05) were let in
    // under the old open rule; send them back through sign-in once.
    session.guilds.every(
      (guild) => typeof guild === "object" && guild !== null && typeof (guild as GuildMembership).managesServer === "boolean",
    )
  );
}

export async function writeSession(session: DashboardSession) {
  const cookieStore = await cookies();
  const payload = Buffer.from(JSON.stringify(session), "utf8").toString("base64url");
  cookieStore.set(sessionCookie, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 12
  });
}

export async function clearSession() {
  const cookieStore = await cookies();
  cookieStore.delete(sessionCookie);
}

/** The guild the dashboard is currently scoped to for this session. */
export function activeGuild(session: DashboardSession): GuildMembership | undefined {
  return session.guilds.find((guild) => guild.guildId === session.activeGuildId);
}

export function activeGuildRoles(session: DashboardSession): string[] {
  return activeGuild(session)?.roles ?? [];
}

/**
 * Per-guild dashboard gate. The server's owner and anyone with Manage Server or
 * Administrator always get in, so a new server can be set up and nobody locks
 * themselves out. Everyone else needs one of that server's staff/admin roles
 * from Settings. With no roles picked yet, only those server managers get in:
 * closed by default (live test 2026-12-05, finding 4).
 */
// TODO(product-feedback): Add scoped delegated management beyond guild-wide
// staff/admin, including owner, administrator, event manager, series/table
// manager, assignment-only, attendance-only, and settings-management scopes.
export function hasAllowedRoleForGuild(
  memberRoles: string[],
  guildSettings: { staffRoleIds?: string[]; adminRoleIds?: string[] },
  managesServer = false,
) {
  if (managesServer) return true;
  const allowed = [...(guildSettings.staffRoleIds ?? []), ...(guildSettings.adminRoleIds ?? [])];
  return allowed.length > 0 && memberRoles.some((role) => allowed.includes(role));
}

/**
 * Who may change Settings: platform admins, the server's owner and people with
 * Manage Server, and the admin roles picked in Settings. With no admin roles
 * picked, only the server managers.
 */
export function canEditSettings(session: DashboardSession, adminRoleIds: string[] | undefined): boolean {
  const guild = activeGuild(session);
  if (session.isPlatformAdmin || guild?.managesServer) return true;
  const admins = adminRoleIds ?? [];
  return admins.length > 0 && (guild?.roles ?? []).some((role) => admins.includes(role));
}

/** User-facing description of this guild's dashboard access gate, for empty states. */
export function guildAccessMessage(guildSettings: { staffRoleIds?: string[]; adminRoleIds?: string[] } | null) {
  const allowed = [...(guildSettings?.staffRoleIds ?? []), ...(guildSettings?.adminRoleIds ?? [])];
  if (allowed.length === 0) {
    return "Only the server owner and people with Manage Server can open the dashboard until you pick staff roles in Settings.";
  }
  return "The dashboard is open to the server owner, people with Manage Server, and the staff and admin roles picked in Settings.";
}

export type DashboardGuildCandidate = {
  guildId: string;
  /** Display name: the user's Discord view of the guild, else the stored name, else the ID. */
  name: string;
  /** False for a platform admin viewing a guild they are not a Discord member of. */
  isMember: boolean;
};

/**
 * Which Artemis-managed guilds a user logging in should be checked against: guilds they
 * are a Discord member of, or every managed guild for a platform admin.
 *
 * `managedGuilds` is the `/api/v1/guilds` response, which is `{ guildId, name }[]`. The
 * OAuth callback once treated it as `string[]`, so no guild ever matched the user's
 * Discord memberships and every login got a 403 (2026-11-14).
 */
export function dashboardGuildCandidates(
  managedGuilds: { guildId: string; name: string | null }[],
  memberOf: { id: string; name: string }[],
  platformAdmin: boolean,
): DashboardGuildCandidate[] {
  const memberOfById = new Map(memberOf.map((guild) => [guild.id, guild]));
  return managedGuilds.flatMap((guild) => {
    const discordGuild = memberOfById.get(guild.guildId);
    if (!discordGuild && !platformAdmin) return [];
    return [
      {
        guildId: guild.guildId,
        name: discordGuild?.name ?? guild.name ?? guild.guildId,
        isMember: Boolean(discordGuild),
      },
    ];
  });
}

/** A `/users/@me/guilds` entry; `permissions` is the member's server-wide bits as a decimal string. */
export type DiscordGuildEntry = { id: string; name: string; owner?: boolean; permissions?: string };

/**
 * The managed-guild list plus a server just added through "Add a server", in
 * case the bot's own onboarding hasn't saved it yet when the user lands back.
 */
export function withAddedGuild(
  managedGuilds: { guildId: string; name: string | null }[],
  added: { id: string; name: string } | undefined,
): { guildId: string; name: string | null }[] {
  if (!added || managedGuilds.some((guild) => guild.guildId === added.id)) return managedGuilds;
  return [...managedGuilds, { guildId: added.id, name: added.name }];
}

export function configuredPlatformAdminIds() {
  return (process.env.PLATFORM_ADMIN_DISCORD_USER_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

export function isPlatformAdmin(discordUserId: string) {
  return configuredPlatformAdminIds().includes(discordUserId);
}

function sign(payload: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required");
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

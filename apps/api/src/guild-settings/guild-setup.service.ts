import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import {
  roleChoices,
  setupChecklist,
  topPosition,
  type CommandOverride,
  type DiscordRoleInfo,
  type Overwrite,
  type RoleChoice,
  type SetupCheck,
} from "@artemis/domain";
import { DiscordError, discord } from "../events/discord-rest.js";
import { PrismaService } from "../prisma/prisma.service.js";

// Q07: the setup checklist and role list behind the web setup page. Read-only:
// it asks Discord what the bot can do and never changes anything there.

const GATEWAY_GUILD_MEMBERS = 1 << 14;
const GATEWAY_GUILD_MEMBERS_LIMITED = 1 << 15;

type BotContext = { botId: string; botRoleIds: string[]; roles: DiscordRoleInfo[] };

@Injectable()
export class GuildSetupService {
  constructor(private readonly prisma: PrismaService) {}

  async listRoles(guildId: string): Promise<RoleChoice[]> {
    const ctx = await this.botContext(guildId);
    return roleChoices(guildId, ctx.roles, topPosition(ctx.roles, ctx.botRoleIds));
  }

  async check(guildId: string): Promise<{ checks: SetupCheck[] }> {
    const token = requireToken();
    const ctx = await this.botContext(guildId);
    const settings = await this.prisma.client.guildSettings.upsert({
      where: { guildId },
      update: {},
      create: { guildId },
    });

    const app = await discord(token, "/applications/@me", "GET").catch(() => null);
    const flags = typeof app?.flags === "number" ? app.flags : null;
    const membersIntent = flags === null ? null : Boolean(flags & (GATEWAY_GUILD_MEMBERS | GATEWAY_GUILD_MEMBERS_LIMITED));

    let eventChannel: { id: string; name: string; type: number; overwrites: Overwrite[] } | null = null;
    if (settings.defaultEventChannelId) {
      try {
        const c = await discord(token, `/channels/${settings.defaultEventChannelId}`, "GET");
        if (c.guild_id === guildId) {
          eventChannel = {
            id: String(c.id),
            name: String(c.name ?? ""),
            type: Number(c.type),
            overwrites: (c.permission_overwrites as Overwrite[] | undefined) ?? [],
          };
        }
      } catch (err) {
        if (!(err instanceof DiscordError) || (err.status !== 404 && err.status !== 403)) throw unavailable(err);
      }
    }

    const postedEvents = await this.prisma.client.event.count({ where: { guildId, messageId: { not: null } } });
    const eventCommandOverrides = app?.id ? await staffCommandOverrides(token, String(app.id), guildId) : null;

    return {
      checks: setupChecklist({
        guildId,
        botId: ctx.botId,
        botRoleIds: ctx.botRoleIds,
        roles: ctx.roles,
        membersIntent,
        settings: {
          defaultTimezone: settings.defaultTimezone,
          defaultEventChannelId: settings.defaultEventChannelId,
          staffRoleIds: settings.staffRoleIds,
          adminRoleIds: settings.adminRoleIds,
          ambassadorRoleIds: settings.ambassadorRoleIds,
          normalRoleIds: settings.normalRoleIds,
          heroicRoleIds: settings.heroicRoleIds,
          nativeEventsEnabled: settings.nativeEventsEnabled,
          attendeeDmsEnabled: settings.attendeeDmsEnabled,
        },
        eventChannel,
        postedEvents,
        eventCommandOverrides,
      }),
    };
  }

  private async botContext(guildId: string): Promise<BotContext> {
    const token = requireToken();
    try {
      const me = await discord(token, "/users/@me", "GET");
      const botId = String(me.id);
      const [member, roles] = await Promise.all([
        discord(token, `/guilds/${guildId}/members/${botId}`, "GET"),
        discord(token, `/guilds/${guildId}/roles`, "GET") as unknown as Promise<DiscordRoleInfo[]>,
      ]);
      return { botId, botRoleIds: (member.roles as string[] | undefined) ?? [], roles };
    } catch (err) {
      throw unavailable(err);
    }
  }
}

/**
 * Integrations overrides that decide who sees the staff-only /event command:
 * the command's own overrides, then app-wide ones for targets it doesn't set.
 * Null when the command isn't registered or Discord won't say, so the setup
 * check is skipped rather than guessed.
 */
async function staffCommandOverrides(token: string, appId: string, guildId: string): Promise<CommandOverride[] | null> {
  try {
    const commands = (await discord(token, `/applications/${appId}/guilds/${guildId}/commands`, "GET")) as unknown as Array<{
      id: string;
      name: string;
    }>;
    const event = Array.isArray(commands) ? commands.find((c) => c.name === "event") : undefined;
    if (!event) return null;
    const all = (await discord(token, `/applications/${appId}/guilds/${guildId}/commands/permissions`, "GET")) as unknown as Array<{
      id: string;
      permissions: CommandOverride[];
    }>;
    const list = Array.isArray(all) ? all : [];
    const own = list.find((p) => p.id === event.id)?.permissions ?? [];
    const appWide = list.find((p) => p.id === appId)?.permissions ?? [];
    return [...own, ...appWide.filter((a) => !own.some((o) => o.type === a.type && o.id === a.id))];
  } catch {
    return null;
  }
}

function requireToken() {
  const token = process.env.DISCORD_TOKEN;
  if (!token) throw new ServiceUnavailableException("DISCORD_TOKEN not set; cannot check Discord setup");
  return token;
}

function unavailable(err: unknown) {
  const status = err instanceof DiscordError ? err.status : "error";
  return new ServiceUnavailableException(`Discord API ${status} while checking setup`);
}

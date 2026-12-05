import { managesDiscordServer } from "@artemis/domain";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { artemisApi, GuildSummary } from "../../../../src/lib/artemis-api";
import {
  dashboardGuildCandidates,
  DiscordGuildEntry,
  GuildMembership,
  hasAllowedRoleForGuild,
  isPlatformAdmin,
  withAddedGuild,
  writeSession,
} from "../../../../src/lib/auth";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const search = request.nextUrl.searchParams;
  const code = search.get("code");
  const state = search.get("state");
  const cookieStore = await cookies();
  const expectedState = cookieStore.get("artemis_oauth_state")?.value;

  // Cancelled on Discord's screen (for example "Add a server" closed without
  // picking one): go back to the app rather than show an error.
  if (search.get("error")) {
    const response = NextResponse.redirect(appUrl("/"));
    response.cookies.delete("artemis_oauth_state");
    return response;
  }

  if (!code || !state || state !== expectedState) {
    return new NextResponse("Invalid OAuth state", { status: 400 });
  }

  const token = await exchangeCode(code);
  const user = await discordGet<{ id: string; username: string; avatar?: string }>("/users/@me", token.access_token);
  const memberOf = await discordGet<DiscordGuildEntry[]>("/users/@me/guilds", token.access_token);
  const memberOfById = new Map(memberOf.map((guild) => [guild.id, guild]));

  // Came back from "Add a server": Discord says which server the bot joined.
  // Only someone who manages that server can set it up from here; the bot
  // also onboards it when it joins, and both steps are safe to repeat.
  const addedGuild = memberOfById.get(search.get("guild_id") ?? "");
  const added = addedGuild && managesDiscordServer(addedGuild) ? addedGuild : undefined;
  if (added) await onboard(added);

  const managedGuilds = withAddedGuild(
    await artemisApi<GuildSummary[]>("/api/v1/guilds").catch(() => [] as GuildSummary[]),
    added,
  );
  const platformAdmin = isPlatformAdmin(user.id);

  const guilds: GuildMembership[] = [];
  for (const { guildId, name, isMember } of dashboardGuildCandidates(managedGuilds, memberOf, platformAdmin)) {
    const settings = await artemisApi<{ staffRoleIds?: string[]; adminRoleIds?: string[] }>(
      `/api/v1/guild-settings?guildId=${guildId}`,
      { guildId },
    ).catch(() => null);

    if (!isMember) {
      // Platform admin viewing a store they aren't a Discord member of: no roles to
      // check, admin status alone grants access.
      guilds.push({ guildId, name, roles: [], managesServer: false });
      continue;
    }

    const member = await discordGet<{ roles: string[] }>(`/users/@me/guilds/${guildId}/member`, token.access_token).catch(
      () => ({ roles: [] as string[] }),
    );

    const managesServer = managesDiscordServer(memberOfById.get(guildId) ?? {});
    if (platformAdmin || hasAllowedRoleForGuild(member.roles, settings ?? {}, managesServer)) {
      guilds.push({ guildId, name, roles: member.roles, managesServer });
    }
  }

  if (guilds.length === 0) {
    const response = new NextResponse(noAccessPage(), {
      status: 403,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    response.cookies.delete("artemis_oauth_state");
    return response;
  }

  const addedHere = added && guilds.some((guild) => guild.guildId === added.id) ? added.id : undefined;

  await writeSession({
    discordUserId: user.id,
    username: user.username,
    avatar: user.avatar,
    guilds,
    activeGuildId: addedHere ?? guilds[0].guildId,
    isPlatformAdmin: platformAdmin,
    createdAt: Date.now(),
  });

  // A newly added server opens on Settings, where the setup check lives.
  const response = NextResponse.redirect(appUrl(addedHere ? "/settings" : "/"));
  response.cookies.delete("artemis_oauth_state");
  return response;
}

async function onboard(guild: DiscordGuildEntry) {
  const guildId = guild.id;
  await artemisApi(`/api/v1/guilds/${guildId}/onboard`, { method: "POST", guildId }).catch(() => null);
  await artemisApi(`/api/v1/guild-settings/${guildId}`, {
    method: "PATCH",
    body: { name: guild.name },
    guildId,
  }).catch(() => null);
}

/** Shown when sign-in worked but no server lets this account in yet. */
function noAccessPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>No servers yet · Artemis</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:4rem auto;padding:0 1.25rem;color:#1b2430}a.button{display:inline-block;background:#2f5bd3;color:#fff;padding:.6rem 1rem;border-radius:.5rem;text-decoration:none;font-weight:600}</style>
</head><body>
<h1>No Artemis servers for this account yet</h1>
<p>If you run a Discord server, add Artemis to it. You need to own the server or have Manage Server.</p>
<p><a class="button" href="/api/auth/add">Add Artemis to a server</a></p>
<p>If Artemis is already in your server, ask whoever set it up to give you one of the staff roles picked in Artemis Settings, then <a href="/api/auth/login">sign in again</a>.</p>
</body></html>`;
}

function appUrl(path: string): URL {
  return new URL(path, required("WEB_APP_URL"));
}

async function exchangeCode(code: string) {
  const response = await fetch("https://discord.com/api/v10/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: required("DISCORD_CLIENT_ID"),
      client_secret: required("DISCORD_CLIENT_SECRET"),
      grant_type: "authorization_code",
      code,
      redirect_uri: required("DISCORD_REDIRECT_URI")
    })
  });
  if (!response.ok) throw new Error(`Discord token exchange failed: ${response.status}`);
  return response.json() as Promise<{ access_token: string }>;
}

async function discordGet<T>(path: string, accessToken: string): Promise<T> {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    headers: { authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) throw new Error(`Discord API failed: ${path} ${response.status}`);
  return response.json() as Promise<T>;
}

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

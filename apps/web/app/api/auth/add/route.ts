import { BOT_INSTALL_PERMISSIONS } from "@artemis/domain";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * "Add a server": one Discord screen that adds the bot (with the permissions
 * the setup check looks for) and signs you in. Discord sends you back to the
 * normal callback with `guild_id`, which sets that server up and opens its
 * Settings. Also usable as the app's Install Link in the Developer Portal.
 * `?guildId=` preselects a server.
 */
export async function GET(request: NextRequest) {
  const state = crypto.randomUUID();
  const params = new URLSearchParams({
    client_id: required("DISCORD_CLIENT_ID"),
    redirect_uri: required("DISCORD_REDIRECT_URI"),
    response_type: "code",
    scope: "bot applications.commands identify guilds guilds.members.read",
    permissions: BOT_INSTALL_PERMISSIONS.toString(),
    integration_type: "0",
    state,
  });
  const guildId = request.nextUrl.searchParams.get("guildId");
  if (guildId && /^\d{17,20}$/.test(guildId)) params.set("guild_id", guildId);

  const response = NextResponse.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
  response.cookies.set("artemis_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 10,
  });
  return response;
}

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

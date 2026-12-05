import { NextRequest, NextResponse } from "next/server";
import { artemisApi, GuildSettings, RoleChoice } from "../../../../../src/lib/artemis-api";
import { hasAllowedRoleForGuild, readSession } from "../../../../../src/lib/auth";

export const runtime = "nodejs";

// Q07: role list for the settings role pickers. Staff/admin only (re-checked
// against the server's current settings), since it reveals the role layout.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ guildId: string }> }) {
  const { guildId } = await params;
  const session = await readSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const membership = session.guilds.find((g) => g.guildId === guildId);
  if (!session.isPlatformAdmin && !membership) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    if (!session.isPlatformAdmin) {
      const settings = await artemisApi<GuildSettings>(`/api/v1/guild-settings?guildId=${encodeURIComponent(guildId)}`, {
        guildId,
      });
      if (!hasAllowedRoleForGuild(membership?.roles ?? [], settings ?? {}, membership?.managesServer)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }
    const roles = await artemisApi<RoleChoice[]>(`/api/v1/guilds/${encodeURIComponent(guildId)}/roles`, { guildId });
    return NextResponse.json(roles);
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 502 });
  }
}

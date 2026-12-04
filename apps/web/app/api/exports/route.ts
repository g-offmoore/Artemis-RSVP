import { NextRequest, NextResponse } from "next/server";
import { artemisApiRaw } from "../../../src/lib/artemis-api";
import { readSession } from "../../../src/lib/auth";

export const runtime = "nodejs";

const KINDS = new Set(["signups", "seating", "attendance"]);

// Q06: download a CSV export for the active server. The API checks the scope
// belongs to this server and records the export in the audit log.
export async function GET(request: NextRequest) {
  const session = await readSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const kind = params.get("kind") ?? "";
  if (!KINDS.has(kind)) return NextResponse.json({ error: "Unknown export" }, { status: 400 });

  const query = new URLSearchParams({
    guildId: session.activeGuildId,
    kind,
    actorDiscordId: session.discordUserId,
  });
  for (const key of ["eventId", "seriesId", "from", "to"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }

  const response = await artemisApiRaw(`/api/v1/exports?${query}`, session.activeGuildId);
  if (!response.ok) {
    return NextResponse.json({ error: await response.text() }, { status: response.status });
  }
  return new NextResponse(response.body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": response.headers.get("content-disposition") ?? 'attachment; filename="artemis-export.csv"',
      "cache-control": "no-store",
    },
  });
}

import { NextRequest, NextResponse } from "next/server";
import { readSession, writeSession } from "../../../../src/lib/auth";

export const runtime = "nodejs";

// Redirects are built on WEB_APP_URL, not request.url: behind Caddy the
// request URL is the container's own address (https://0.0.0.0:3000), which
// sent every server switch to a dead page. 303 so the browser follows with GET.
export async function POST(request: NextRequest) {
  const session = await readSession();
  if (!session) {
    return NextResponse.redirect(appUrl("/api/auth/login"), 303);
  }

  const formData = await request.formData();
  const guildId = String(formData.get("guildId") ?? "");

  const allowed = session.guilds.some((guild) => guild.guildId === guildId);
  if (allowed) {
    await writeSession({ ...session, activeGuildId: guildId });
  }

  return NextResponse.redirect(appUrl(safePath(formData.get("redirectTo"))), 303);
}

/** Only same-site paths: "/events/1" yes, "//evil.com" or "https://…" no. */
function safePath(value: FormDataEntryValue | null): string {
  const path = typeof value === "string" ? value : "";
  return path.startsWith("/") && !path.startsWith("//") && !path.startsWith("/\\") ? path : "/";
}

function appUrl(path: string): URL {
  const base = process.env.WEB_APP_URL;
  if (!base) throw new Error("WEB_APP_URL is required");
  return new URL(path, base);
}

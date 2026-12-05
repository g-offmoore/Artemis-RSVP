"use client";

import type { GuildMembership } from "../src/lib/auth";

export function GuildSwitcher({
  guilds,
  activeGuildId,
  inputId = "server-switch",
}: {
  guilds: GuildMembership[];
  activeGuildId: string;
  inputId?: string;
}) {
  if (guilds.length <= 1) {
    return (
      <div className="server-switch">
        <span>Server</span>
        <div className="server-name">{guilds[0]?.name}</div>
      </div>
    );
  }

  return (
    <form action="/api/guild/switch" method="post" className="server-switch">
      <label htmlFor={inputId} style={{ display: "contents" }}>
        <span>Server</span>
      </label>
      <select
        id={inputId}
        name="guildId"
        defaultValue={activeGuildId}
        onChange={(event) => event.currentTarget.form?.requestSubmit()}
      >
        {guilds.map((guild) => (
          <option key={guild.guildId} value={guild.guildId}>
            {guild.name}
          </option>
        ))}
      </select>
    </form>
  );
}

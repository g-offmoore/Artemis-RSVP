// Minimal Discord REST call for API-side features (digest, native events).
// Errors carry the HTTP status, Discord error code and any 429 retry_after.

export class DiscordError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | null,
    readonly retryAfterMs: number | null,
    message: string,
  ) {
    super(message);
  }
}

export async function discord(
  token: string,
  path: string,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  body?: unknown,
): Promise<Record<string, unknown>> {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method,
    headers: {
      authorization: `Bot ${token}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text().catch(() => "");
  if (!response.ok) {
    let code: number | null = null;
    let retryAfterMs: number | null = null;
    try {
      const parsed = JSON.parse(text) as { code?: number; retry_after?: number };
      code = typeof parsed.code === "number" ? parsed.code : null;
      if (typeof parsed.retry_after === "number") retryAfterMs = Math.ceil(parsed.retry_after * 1000);
    } catch {
      // Not JSON.
    }
    throw new DiscordError(response.status, code, retryAfterMs, `Discord API ${response.status} (${path}): ${text.slice(0, 300)}`);
  }
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

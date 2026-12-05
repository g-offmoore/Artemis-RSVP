import { afterEach, describe, expect, it, vi } from "vitest";
import { ArtemisApi } from "./api.js";
import type { BotConfig } from "./config.js";

// Found in a live test (2026-12-05): the bot sent content-type JSON with no
// body, and the API (Fastify) answered 400, so onboarding, draft confirm and
// cancel failed in production.
describe("ArtemisApi request headers", () => {
  afterEach(() => vi.unstubAllGlobals());

  function capture() {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response("{}", { status: 200 });
      }),
    );
    return calls;
  }

  const api = new ArtemisApi({ API_URL: "http://api:3000", INTERNAL_API_TOKEN: "t" } as BotConfig);

  it("sends no JSON content-type when there is no body", async () => {
    const calls = capture();
    await api.onboardGuild("123456789012345678");
    await api.confirmDraft("d1", "123456789012345678");
    await api.cancelRsvp("e1", "123456789012345678");
    for (const { init } of calls) {
      const headers = init.headers as Record<string, string>;
      expect(headers["content-type"]).toBeUndefined();
      expect(init.body).toBeUndefined();
    }
    expect(calls).toHaveLength(3);
  });

  it("sends JSON with a content-type when there is a body", async () => {
    const calls = capture();
    await api.publishEvent("e1", "123456789012345678");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/json");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ actorDiscordId: "123456789012345678" });
  });
});

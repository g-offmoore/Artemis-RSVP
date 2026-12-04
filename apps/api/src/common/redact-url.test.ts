import { describe, expect, it } from "vitest";
import { redactUrl, serializeRequestForLog } from "./redact-url.js";

describe("redactUrl (P04)", () => {
  const token = "A".repeat(43);

  it("hides the calendar token, with or without a query string", () => {
    expect(redactUrl(`/api/v1/calendar/${token}.ics`)).toBe("/api/v1/calendar/[redacted]");
    expect(redactUrl(`/api/v1/calendar/${token}.ics?x=1`)).toBe("/api/v1/calendar/[redacted]?x=1");
  });

  it("leaves other routes alone, including feed management", () => {
    expect(redactUrl("/api/v1/calendar-feeds/personal?guildId=1")).toBe("/api/v1/calendar-feeds/personal?guildId=1");
    expect(redactUrl("/api/v1/events/abc")).toBe("/api/v1/events/abc");
    expect(redactUrl(undefined)).toBeUndefined();
  });

  it("is what the request log records", () => {
    const logged = serializeRequestForLog({ method: "GET", url: `/api/v1/calendar/${token}.ics` });
    expect(JSON.stringify(logged)).not.toContain(token);
  });
});

import { describe, expect, it } from "vitest";
import { nativeEventDesired, nativeEventPayload } from "./native-event.js";

const now = new Date("2026-12-10T15:00:00Z");
const base = {
  guildId: "g1",
  channelId: "c1",
  messageId: "m1",
  title: "Board game night",
  description: "Bring snacks.",
  status: "SCHEDULED",
  startAt: new Date("2026-12-12T23:00:00Z"),
  endAt: new Date("2026-12-13T03:00:00Z"),
};

describe("native Discord event mirror (Q04)", () => {
  it("builds an external, server-only event that links to the post", () => {
    const p = nativeEventPayload(base);
    expect(p).toMatchObject({ entity_type: 3, privacy_level: 2, name: "Board game night" });
    expect(p.entity_metadata.location).toBe("https://discord.com/channels/g1/c1/m1");
    expect(p.description).toContain("does not save a seat");
    expect(p.entity_metadata.location.length).toBeLessThanOrEqual(100);
  });

  it("keeps Discord's length limits", () => {
    const p = nativeEventPayload({ ...base, title: "x".repeat(300), description: "y".repeat(3000) });
    expect(p.name.length).toBe(100);
    expect(p.description.length).toBe(1000);
  });

  it("follows the event's lifecycle", () => {
    expect(nativeEventDesired({ ...base, status: "DRAFT" }, now).state).toBe("NONE");
    expect(nativeEventDesired(base, now)).toMatchObject({ state: "SCHEDULED", mayCreate: true });
    expect(nativeEventDesired({ ...base, status: "CANCELLED" }, now).state).toBe("CANCELED");
    expect(nativeEventDesired(base, new Date("2026-12-13T00:00:00Z")).state).toBe("ACTIVE");
    expect(nativeEventDesired(base, new Date("2026-12-13T04:00:00Z")).state).toBe("COMPLETED");
  });

  it("does not create unposted or far-off events, but still updates existing ones", () => {
    expect(nativeEventDesired({ ...base, messageId: null }, now)).toMatchObject({ state: "SCHEDULED", mayCreate: false });
    const far = { ...base, startAt: new Date("2027-03-01T23:00:00Z"), endAt: new Date("2027-03-02T03:00:00Z") };
    expect(nativeEventDesired(far, now)).toMatchObject({ state: "SCHEDULED", mayCreate: false });
  });
});

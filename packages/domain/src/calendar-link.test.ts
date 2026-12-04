import { describe, expect, it } from "vitest";
import { calendarLinkButtons, calendarLinkText } from "./index.js";

const ids = (rows: { customId: string }[][]) => rows.flat().map((b) => b.customId);

describe("personal calendar link panel (P04)", () => {
  it("offers a link when there is none", () => {
    expect(ids(calendarLinkButtons("e1", { active: false }))).toEqual(["me-calendar-new:e1", "me-refresh:e1"]);
    expect(calendarLinkText({ active: false })).toContain("Get a link");
  });

  it("with a link on, offers a new link or turning it off, without showing it", () => {
    expect(ids(calendarLinkButtons("e1", { active: true }))).toEqual([
      "me-calendar-new:e1",
      "me-calendar-off:e1",
      "me-refresh:e1",
    ]);
    expect(calendarLinkText({ active: true })).toContain("can't show it again");
  });

  it("shows a new link once, with the privacy and polling notes", () => {
    const text = calendarLinkText(
      { active: true },
      { url: "https://x.test/api/v1/calendar/abc.ics", webcalUrl: "webcal://x.test/api/v1/calendar/abc.ics" },
    );
    expect(text).toContain("<https://x.test/api/v1/calendar/abc.ics>");
    expect(text).toContain("Keep it private");
    expect(text).toContain("not instant");
  });
});

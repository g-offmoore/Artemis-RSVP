import { describe, expect, it } from "vitest";
import { csvCell, csvRow } from "./index.js";

describe("CSV (Q06)", () => {
  it.each(["=HYPERLINK(\"x\")", "+1", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"])("neutralizes formula %j", (value) => {
    expect(csvCell(value).replace(/^"/, "").startsWith("'")).toBe(true);
  });

  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('Ana "the bard", jr')).toBe('"Ana ""the bard"", jr"');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });

  it("writes dates as ISO and blanks for missing values", () => {
    expect(csvRow([new Date("2026-12-12T23:00:00Z"), null, undefined, 3])).toBe("2026-12-12T23:00:00.000Z,,,3\r\n");
  });
});

// Q06: CSV for staff exports. Values that a spreadsheet would run as a
// formula (=, +, -, @, tab, carriage return at the start) get a leading
// apostrophe so they are shown as text. Everything is quoted when needed.

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function csvRow(values: unknown[]): string {
  return `${values.map(csvCell).join(",")}\r\n`;
}

export const EXPORT_KINDS = ["signups", "seating", "attendance"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

// Column headers per export. Private seating preferences (who to sit with or
// avoid) and attendance notes are never exported.
export const EXPORT_COLUMNS: Record<ExportKind, string[]> = {
  signups: [
    "event_id",
    "event_title",
    "event_start",
    "name",
    "discord_user_id",
    "type",
    "guest_of",
    "role",
    "category",
    "status",
    "signed_up_at",
  ],
  seating: ["event_id", "event_title", "event_start", "name", "discord_user_id", "type", "group", "host", "seating_status"],
  attendance: [
    "event_id",
    "event_title",
    "event_start",
    "name",
    "discord_user_id",
    "type",
    "attendance",
    "marked_by",
    "marked_at",
  ],
};
